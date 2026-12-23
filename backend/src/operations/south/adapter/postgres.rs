use crate::operations::domain::{
    CustomerCommand, FeedbackCommand, MAX_HOME_BANNERS, Media, ResourceAction, ResourceCommand,
};
use crate::{
    business::{Actor, Error, Result, require},
    operations::south::port::*,
    schools::{domain::ImageRef, south::adapter::postgres::preview},
};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;
mod home_entries;
mod home_popups;
mod media;
mod services;
impl Repository {
    pub async fn cleanup_metrics(&self) -> Result<()> {
        let mut tx = self.0.begin().await?;
        sqlx::query("DELETE FROM operation_metric_events WHERE ctid IN (SELECT ctid FROM operation_metric_events WHERE created_at<now()-interval '8 days' LIMIT 1000 FOR UPDATE SKIP LOCKED)")
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM operation_daily_metrics WHERE ctid IN (SELECT ctid FROM operation_daily_metrics WHERE day<(now() AT TIME ZONE 'Asia/Shanghai')::date-365 LIMIT 1000 FOR UPDATE SKIP LOCKED)").execute(&mut *tx).await?;
        sqlx::query("DELETE FROM operation_report_snapshots WHERE id IN (SELECT id FROM operation_report_snapshots WHERE expires_at<now() ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
#[derive(Clone)]
pub struct Repository(
    pub PgPool,
    pub crate::media::south::adapter::filesystem::Files,
);
fn school(s: Option<Uuid>) -> Result<Uuid> {
    s.ok_or(Error::Forbidden)
}
async fn auth_read(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Option<Uuid>,
    role: &str,
) -> Result<()> {
    if role != "member" {
        if !a.is_admin_browser() {
            return Err(Error::Forbidden);
        }
        if s.is_none() {
            a.platform()?;
        }
        let allowed: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts a JOIN sessions se ON se.account_id=a.id WHERE a.id=$1 AND a.active AND se.token_hash=$3 AND se.kind='admin_browser' AND linjian_session_valid(se) AND CASE WHEN $2::uuid IS NULL THEN a.platform_admin ELSE forum_has_permission(a.id,$2,$4) END)")
            .bind(a.id).bind(s).bind(&a.session_hash).bind(role).fetch_one(&mut **tx).await?;
        if !allowed {
            return Err(Error::Forbidden);
        }
    } else {
        a.authorize(school(s)?, "member")?;
    }
    if let Some(school) = s {
        crate::miniapp_users::south::adapter::postgres::guard_read(tx, a, school).await?;
    }
    Ok(())
}

async fn read_transaction(pool: &PgPool) -> Result<Transaction<'static, Postgres>> {
    let mut tx = pool.begin().await?;
    // Configuration tokens and their resources must come from one MVCC snapshot.
    // READ ONLY also prevents a future GET from silently reintroducing writes/row locks.
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}

async fn auth(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Option<Uuid>,
    role: &str,
) -> Result<()> {
    if role != "member" {
        if let Some(school) = s {
            crate::schools::south::adapter::postgres::permissions::authorize(tx, a, school, role)
                .await?;
        } else {
            a.platform()?;
            preview::platform(tx, a).await?;
        }
    } else {
        a.authorize(school(s)?, "member")?;
    }
    if let Some(school) = s {
        crate::miniapp_users::south::adapter::postgres::guard_write(tx, a, school).await?;
    }
    Ok(())
}
async fn audit(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Option<Uuid>,
    action: &str,
    id: Uuid,
    detail: Value,
) -> Result<()> {
    crate::audit::south::adapter::postgres::record(
        tx,
        a,
        s.unwrap_or(Uuid::nil()),
        action,
        id,
        detail,
    )
    .await
}
fn needle(s: Option<&str>) -> String {
    s.unwrap_or("")
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}
const RESOURCE_VIEW: &str = "SELECT to_jsonb(r)||jsonb_build_object('school_name',coalesce(s.name,'平台默认'),'needs_repair',(char_length(btrim(r.title)) NOT BETWEEN 1 AND 100 OR (r.kind='qrcode' AND char_length(r.content)>255) OR NOT EXISTS(SELECT 1 FROM operational_media m WHERE m.id::text=r.image_ref->>'id' AND m.school_id IS NOT DISTINCT FROM r.school_id)),'image_url',CASE WHEN r.image_ref IS NULL THEN NULL ELSE CASE WHEN r.school_id IS NULL THEN '/api/v1/platform/resource-artwork/'||(r.image_ref->>'id') ELSE '/api/v1/schools/'||r.school_id||'/operations-images/'||r.id END END) FROM operation_resources r LEFT JOIN schools s ON s.id=r.school_id";
async fn resource_get(
    tx: &mut Transaction<'_, Postgres>,
    s: Option<Uuid>,
    kind: &str,
    id: Uuid,
) -> Result<Value> {
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!("{RESOURCE_VIEW} WHERE r.school_id IS NOT DISTINCT FROM $1 AND (r.kind=$2 OR ($2='qrcode' AND r.kind='home_popup' AND r.popup_style='qrcode' AND r.popup_publication IS NOT NULL AND r.popup_strategy IN ('always','daily','interval'))) AND r.id=$3 AND r.deleted_at IS NULL"))).bind(s).bind(kind).bind(id).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)
}
async fn check_image(tx: &mut Transaction<'_, Postgres>, s: Option<Uuid>, id: Uuid) -> Result<()> {
    sqlx::query("SELECT id FROM operational_media WHERE id=$1 AND school_id IS NOT DISTINCT FROM $2 FOR SHARE").bind(id).bind(s).fetch_optional(&mut **tx).await?.ok_or(Error::Forbidden)?;
    Ok(())
}
async fn check_qr(
    tx: &mut Transaction<'_, Postgres>,
    files: &crate::media::south::adapter::filesystem::Files,
    scope: Option<Uuid>,
    asset: Uuid,
) -> Result<()> {
    let row = sqlx::query("SELECT f.sha256,f.size_bytes,f.store_id FROM file_assets f JOIN operational_media m ON m.id=f.id WHERE f.id=$1 AND f.state='ready' AND f.purpose='operation_artwork' AND f.school_id IS NOT DISTINCT FROM $2 AND m.school_id IS NOT DISTINCT FROM $2 FOR SHARE OF f,m")
        .bind(asset).bind(scope).fetch_optional(&mut **tx).await?.ok_or(Error::Forbidden)?;
    let size: i64 = row.get("size_bytes");
    require(
        size > 0 && size <= crate::media::domain::qr::MAX_BYTES as i64,
        "二维码图片不能超过 512 KiB",
    )?;
    let bytes = files
        .read(row.get("store_id"), asset, size, row.get("sha256"))
        .await?;
    files.validate_qr(bytes).await
}
async fn check_action(
    tx: &mut Transaction<'_, Postgres>,
    s: Option<Uuid>,
    action: &ResourceAction,
) -> Result<()> {
    if let ResourceAction::InternalPage { page, object_id } = action
        && page == "post"
    {
        let s = s.ok_or_else(|| Error::Invalid("平台广告不能引用学校帖子".into()))?;
        sqlx::query("SELECT id FROM posts WHERE id=$1 AND school_id=$2 AND linjian_post_public(posts) FOR SHARE").bind(object_id).bind(s).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    }
    Ok(())
}
/// Shared resource selection. GET never counts views.
pub async fn effective_resources(pool: &PgPool, s: Uuid) -> Result<Vec<Value>> {
    effective_resources_with(pool, s).await
}
async fn effective_resources_with<
    'connection,
    E: sqlx::Executor<'connection, Database = Postgres>,
>(
    executor: E,
    s: Uuid,
) -> Result<Vec<Value>> {
    let mut rows:Vec<Value>=sqlx::query_scalar("SELECT to_jsonb(r)||jsonb_build_object('image_url',CASE WHEN r.image_ref->>'kind'='asset' THEN '/api/v1/schools/'||($1::uuid)::text||'/operation-media/'||r.id ELSE NULL END,'action_available',CASE WHEN r.action->>'kind'='internal_page' AND r.action->>'page'='post' THEN EXISTS(SELECT 1 FROM posts p WHERE p.id::text=r.action->>'object_id' AND p.school_id=$1 AND linjian_post_public(p)) ELSE true END) FROM operation_resources r WHERE r.deleted_at IS NULL AND r.kind IN ('banner','qrcode') AND (r.kind NOT IN ('banner','qrcode') OR (char_length(btrim(r.title)) BETWEEN 1 AND 100 AND (r.kind<>'qrcode' OR char_length(r.content)<=255) AND EXISTS(SELECT 1 FROM operational_media m WHERE m.id::text=r.image_ref->>'id' AND m.school_id IS NOT DISTINCT FROM r.school_id))) AND r.active AND (r.starts_at IS NULL OR r.starts_at<=now()) AND (r.ends_at IS NULL OR r.ends_at>now()) AND (r.school_id=$1 OR (r.school_id IS NULL AND (r.kind='banner' OR NOT EXISTS(SELECT 1 FROM operation_resources c WHERE c.school_id=$1 AND c.kind=r.kind AND c.deleted_at IS NULL AND c.active AND (c.kind NOT IN ('banner','qrcode') OR (char_length(btrim(c.title)) BETWEEN 1 AND 100 AND (c.kind<>'qrcode' OR char_length(c.content)<=255) AND EXISTS(SELECT 1 FROM operational_media cm WHERE cm.id::text=c.image_ref->>'id' AND cm.school_id IS NOT DISTINCT FROM c.school_id))) AND (c.starts_at IS NULL OR c.starts_at<=now()) AND (c.ends_at IS NULL OR c.ends_at>now()))))) ORDER BY (r.school_id IS NULL),r.sort_order DESC,r.id ASC").bind(s).fetch_all(executor).await?;
    let mut qr = false;
    let mut banners = 0;
    rows.retain(|r| {
        if r["kind"] == "qrcode" {
            if qr {
                return false;
            }
            qr = true;
        }
        if r["kind"] == "banner" {
            banners += 1;
            return banners <= MAX_HOME_BANNERS;
        }
        true
    });
    Ok(rows)
}
async fn customer(tx: &mut Transaction<'_, Postgres>) -> Result<Value> {
    Ok(sqlx::query_scalar("SELECT to_jsonb(c)-'singleton'||jsonb_build_object('id','current') FROM customer_config c WHERE singleton").fetch_optional(&mut **tx).await?.unwrap_or(json!({"id":"current","revision":0,"enabled":false,"business_asset_id":null,"join_asset_id":null,"service_asset_id":null,"fallback_asset_id":null,"note":"添加客服微信后，请备注来意"})))
}
const FEEDBACK_VIEW: &str = "SELECT (to_jsonb(c)-'submitted_ip'-'submission_key')||jsonb_build_object('submitted_ip',host(c.submitted_ip),'reporter_name',coalesce(nullif(u.nickname,''),nullif(a.display_name,''),'未知用户'),'school_name',s.name) FROM cases c JOIN schools s ON s.id=c.school_id LEFT JOIN accounts a ON a.id=c.account_id LEFT JOIN miniapp_users u ON u.account_id=c.account_id";
async fn feedback_get(tx: &mut Transaction<'_, Postgres>, s: Uuid, id: Uuid) -> Result<Value> {
    let mut v:Value=sqlx::query_scalar(sqlx::AssertSqlSafe(format!("{FEEDBACK_VIEW} WHERE c.school_id=$1 AND c.id=$2 AND c.kind='feedback' AND c.deleted_at IS NULL"))).bind(s).bind(id).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    if let Some(images) = v["images"].as_array_mut() {
        for image in images {
            if let Some(media) = image
                .as_str()
                .and_then(|u| u.rsplit('/').next())
                .and_then(|u| u.parse::<Uuid>().ok())
            {
                *image = json!(format!("/api/v1/schools/{s}/feedback/{id}/images/{media}"));
            }
        }
    }
    Ok(v)
}
#[derive(Clone)]
enum MediaRequest {
    HomePopup {
        id: Uuid,
        revision: i64,
    },
    HomeEntry {
        id: Uuid,
        revision: i64,
    },
    Published(Uuid),
    Service {
        id: Uuid,
        asset: Uuid,
        version: Option<Uuid>,
        channel: Option<String>,
    },
    Customer(String),
    Resource(Uuid),
    Feedback {
        case: Uuid,
        media: Uuid,
    },
}

impl Repository {
    async fn download(
        &self,
        actor: &Actor,
        school: Uuid,
        request: MediaRequest,
    ) -> Result<crate::operations::domain::Media> {
        let started = std::time::Instant::now();
        let metadata = self.download_metadata(actor, school, &request).await?;
        let bytes = self
            .1
            .read(metadata.1, metadata.0, metadata.2, metadata.3.clone())
            .await?;
        if self.download_metadata(actor, school, &request).await? != metadata {
            return Err(Error::NotFound);
        }
        tracing::debug!(
            elapsed_ms = started.elapsed().as_millis() as u64,
            size_bytes = bytes.len(),
            "operations media download"
        );
        Ok(crate::operations::domain::Media {
            mime: metadata.4,
            bytes,
        })
    }
    pub(crate) async fn published_resource_image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> Result<Media> {
        self.download(actor, school, MediaRequest::Published(id))
            .await
    }
}

impl HomeEntryStore for Repository {
    async fn run_home_entries(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        c: crate::operations::domain::home_entries::Command,
    ) -> Result<Value> {
        let mut tx = if c.is_read() {
            read_transaction(&self.0).await?
        } else {
            crate::media::south::adapter::lifecycle::begin(&self.0).await?
        };
        let result = home_entries::execute(&mut tx, a, s, c).await?;
        tx.commit().await?;
        Ok(result)
    }
    async fn home_entries_image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        revision: i64,
    ) -> Result<Media> {
        self.download(actor, school, MediaRequest::HomeEntry { id, revision })
            .await
    }
    async fn post_options(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        page: crate::business::Page,
        context: String,
    ) -> Result<Value> {
        let mut tx = read_transaction(&self.0).await?;
        let result = {
            let school = school(s)?;
            match context.as_str() {
                crate::schools::domain::permissions::HOME_ENTRY_READ_CONTEXT => {
                    preview::platform_school_read(&mut tx, a, school).await?;
                }
                "operation.banner.create"
                | "operation.banner.update"
                | "operation.popup.create"
                | "operation.popup.update" => {
                    auth_read(&mut tx, a, s, &context).await?;
                }
                _ => return Err(Error::Forbidden),
            }
            let (limit, offset) = page.fetch_bounds()?;
            let rows: Vec<Value> = sqlx::query_scalar("SELECT jsonb_build_object('id',id,'title',title,'content',content,'images',linjian_post_image_urls(id)) FROM posts WHERE school_id=$1 AND linjian_post_public(posts) AND (title ILIKE $2 OR content ILIKE $2) ORDER BY created_at DESC,id LIMIT $3 OFFSET $4").bind(school).bind(format!("%{}%",page.search.as_deref().unwrap_or(""))).bind(limit).bind(offset).fetch_all(&mut *tx).await?;
            let rows: Vec<Value> = rows
                .into_iter()
                .map(|row| {
                    let post = crate::community::domain::post_text::project(row);
                    json!({"id":post["id"],"display_label":post["display_label"]})
                })
                .collect();
            json!(rows)
        };
        tx.commit().await?;
        Ok(result)
    }
}

impl HomePopupStore for Repository {
    async fn run_home_popups(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        c: crate::operations::domain::home_popups::Command,
    ) -> Result<Value> {
        let mut tx = if c.is_read() {
            read_transaction(&self.0).await?
        } else {
            crate::media::south::adapter::lifecycle::begin(&self.0).await?
        };
        let result = home_popups::execute(&mut tx, &self.1, a, s, c).await?;
        tx.commit().await?;
        Ok(result)
    }
    async fn home_popups_image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        revision: i64,
    ) -> Result<Media> {
        self.download(actor, school, MediaRequest::HomePopup { id, revision })
            .await
    }
}

impl ServiceCatalogStore for Repository {
    async fn run_services(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        c: crate::operations::domain::services::ServiceCommand,
    ) -> Result<Value> {
        let mut tx = if services::read_command(&c) {
            read_transaction(&self.0).await?
        } else {
            crate::media::south::adapter::lifecycle::begin(&self.0).await?
        };
        let result = services::execute(&mut tx, a, s, c).await?;
        tx.commit().await?;
        Ok(result)
    }
    async fn services_image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        asset: Uuid,
        version: Option<Uuid>,
        channel: Option<String>,
    ) -> Result<Media> {
        self.download(
            actor,
            school,
            MediaRequest::Service {
                id,
                asset,
                version,
                channel,
            },
        )
        .await
    }
}

impl ResourceStore for Repository {
    async fn run_resources(&self, a: &Actor, s: Option<Uuid>, c: ResourceCommand) -> Result<Value> {
        let mut tx = if matches!(
            c,
            ResourceCommand::List { .. } | ResourceCommand::Get { .. }
        ) {
            read_transaction(&self.0).await?
        } else {
            crate::media::south::adapter::lifecycle::begin(&self.0).await?
        };
        let result = match c {
            ResourceCommand::List { kind, q } => {
                auth_read(
                    &mut tx,
                    a,
                    s,
                    &format!(
                        "operation.{}.read",
                        if kind == "qrcode" { "qrcode" } else { "banner" }
                    ),
                )
                .await?;
                let scope = if q.defaults { None } else { s };
                let (limit, offset) = q.page().fetch_bounds()?;
                let mut rows:Vec<Value>=sqlx::query_scalar(sqlx::AssertSqlSafe(format!("{RESOURCE_VIEW} WHERE r.school_id IS NOT DISTINCT FROM $1 AND (r.kind=$2 OR ($2='qrcode' AND r.kind='home_popup' AND r.popup_style='qrcode' AND r.popup_publication IS NOT NULL AND r.popup_strategy IN ('always','daily','interval'))) AND r.deleted_at IS NULL AND r.title ILIKE '%'||$3||'%' AND ($4='' OR r.active=($4='normal')) AND ($5='' OR r.popup_strategy=$5) AND ($6='' OR r.action->>'kind'=$6) AND ($7::timestamptz IS NULL OR r.starts_at>=$7) AND ($8::timestamptz IS NULL OR r.ends_at<=$8) ORDER BY r.sort_order DESC,r.id ASC LIMIT $9 OFFSET $10"))).bind(scope).bind(&kind).bind(needle(q.search.as_deref())).bind(q.status.unwrap_or_default()).bind(q.strategy.unwrap_or_default()).bind(q.action.unwrap_or_default()).bind(q.starts_at).bind(q.ends_at).bind(limit).bind(offset).fetch_all(&mut *tx).await?;
                for row in &mut rows {
                    if kind == "qrcode" {
                        home_popups::legacy_row(row);
                    }
                    if row["image_ref"].is_object()
                        && let Some(s) = s
                    {
                        row["image_url"] = json!(format!(
                            "/api/v1/schools/{s}/operations-images/{}",
                            row["id"].as_str().unwrap_or("")
                        ));
                    }
                }
                json!(rows)
            }
            ResourceCommand::Get { kind, id } => {
                auth_read(
                    &mut tx,
                    a,
                    s,
                    &format!(
                        "operation.{}.read",
                        if kind == "qrcode" { "qrcode" } else { "banner" }
                    ),
                )
                .await?;
                let mut row = resource_get(&mut tx, s, &kind, id).await?;
                if kind == "qrcode" {
                    home_popups::legacy_row(&mut row);
                }
                row
            }
            ResourceCommand::Save { kind, id, input: v } => {
                auth(
                    &mut tx,
                    a,
                    s,
                    &format!(
                        "operation.{}.{}",
                        if kind == "qrcode" { "qrcode" } else { "banner" },
                        if id.is_some() { "update" } else { "create" }
                    ),
                )
                .await?;
                sqlx::query("SELECT pg_advisory_xact_lock(78234610244)")
                    .execute(&mut *tx)
                    .await?;
                let prior = if let Some(id) = id {
                    Some(resource_get(&mut tx, s, &kind, id).await?)
                } else {
                    None
                };
                if let Some(p) = &prior {
                    if p["revision"].as_i64() != Some(v.revision) {
                        return Err(Error::Conflict);
                    }
                } else {
                    require(v.revision == 0, "新增不能指定旧版本")?;
                    // The existing transaction lock above serializes all resource saves,
                    // including the platform scope. Keep count and insert under that lock.
                    if kind == "banner" {
                        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM operation_resources WHERE school_id IS NOT DISTINCT FROM $1 AND kind='banner' AND deleted_at IS NULL")
                            .bind(s)
                            .fetch_one(&mut *tx)
                            .await?;
                        if count >= MAX_HOME_BANNERS {
                            return Err(Error::BannerLimitExceeded);
                        }
                    }
                }
                let ImageRef::Asset { id: asset } = v.image_ref;
                check_image(&mut tx, s, asset).await?;
                if kind == "qrcode"
                    && (v.active
                        || prior.as_ref().is_none_or(|old| {
                            old["image_ref"]["id"].as_str() != Some(asset.to_string().as_str())
                        }))
                {
                    check_qr(&mut tx, &self.1, s, asset).await?;
                }
                if !a.platform_admin {
                    let valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM file_assets WHERE id=$1 AND artwork_permission LIKE $2)").bind(asset).bind(format!("operation.{kind}.%" )).fetch_one(&mut *tx).await?;
                    if !valid {
                        return Err(Error::Forbidden);
                    }
                }
                check_action(&mut tx, s, &v.action).await?;
                let id = id.unwrap_or_else(Uuid::now_v7);
                if prior.is_some() {
                    let n=sqlx::query("UPDATE operation_resources SET title=$3,content=$4,image_ref=$5,action=$6,active=$7,sort_order=$8,starts_at=$9,ends_at=$10,popup_strategy=$11,popup_interval_days=$12,revision=revision+1 WHERE id=$1 AND school_id IS NOT DISTINCT FROM $2 AND revision=$13 AND deleted_at IS NULL").bind(id).bind(s).bind(&v.title).bind(&v.content).bind(json!({"kind":"asset","id":asset})).bind(json!(v.action)).bind(v.active).bind(v.sort_order).bind(v.starts_at).bind(v.ends_at).bind(&v.popup_strategy).bind(v.popup_interval_days).bind(v.revision).execute(&mut *tx).await?.rows_affected();
                    if n != 1 {
                        return Err(Error::Conflict);
                    }
                } else {
                    sqlx::query("INSERT INTO operation_resources(id,school_id,kind,title,content,image_ref,action,active,sort_order,starts_at,ends_at,popup_strategy,popup_interval_days) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)").bind(id).bind(s).bind(&kind).bind(&v.title).bind(&v.content).bind(json!({"kind":"asset","id":asset})).bind(json!(v.action)).bind(v.active).bind(v.sort_order).bind(v.starts_at).bind(v.ends_at).bind(&v.popup_strategy).bind(v.popup_interval_days).execute(&mut *tx).await?;
                }
                let current = resource_get(&mut tx, s, &kind, id).await?;
                sqlx::query("INSERT INTO operation_resource_publications(id,resource_id,school_id,actor_id,snapshot) VALUES($1,$2,$3,$4,$5)").bind(Uuid::now_v7()).bind(id).bind(s).bind(a.id).bind(&current).execute(&mut *tx).await?;
                audit(
                    &mut tx,
                    a,
                    s,
                    "resource.operations.save",
                    id,
                    json!({"kind":kind,"revision":current["revision"]}),
                )
                .await?;
                current
            }
            ResourceCommand::Delete { kind, id, revision } => {
                auth(
                    &mut tx,
                    a,
                    s,
                    &format!(
                        "operation.{}.delete",
                        if kind == "qrcode" { "qrcode" } else { "banner" }
                    ),
                )
                .await?;
                let n=sqlx::query("UPDATE operation_resources SET deleted_at=now(),revision=revision+1 WHERE id=$1 AND school_id IS NOT DISTINCT FROM $2 AND kind=$3 AND revision=$4 AND deleted_at IS NULL").bind(id).bind(s).bind(kind).bind(revision).execute(&mut *tx).await?.rows_affected();
                if n != 1 {
                    return Err(Error::Conflict);
                }
                audit(
                    &mut tx,
                    a,
                    s,
                    "resource.operations.delete",
                    id,
                    json!({"revision":revision}),
                )
                .await?;
                Value::Null
            }
        };
        tx.commit().await?;
        Ok(result)
    }
    async fn resources_image(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Media> {
        self.download(actor, school, MediaRequest::Resource(id))
            .await
    }
}

impl CustomerContactStore for Repository {
    async fn run_customer_contact(
        &self,
        a: &Actor,
        _scope: Option<Uuid>,
        c: CustomerCommand,
    ) -> Result<Value> {
        if let CustomerCommand::Save(input) = &c {
            let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
            auth(&mut tx, a, None, "admin").await?;
            let old = customer(&mut tx).await?;
            if old["revision"].as_i64() != Some(input.revision) {
                return Err(Error::Conflict);
            }
            tx.commit().await?;
            let repository = crate::schools::south::adapter::postgres::Repository(self.0.clone());
            let assets: std::collections::BTreeMap<_, _> = [
                ("business_asset_id", input.business_asset_id),
                ("join_asset_id", input.join_asset_id),
                ("service_asset_id", input.service_asset_id),
                ("fallback_asset_id", input.fallback_asset_id),
            ]
            .into_iter()
            .filter_map(|(field, asset)| {
                asset
                    .filter(|id| {
                        input.enabled || old[field].as_str() != Some(id.to_string().as_str())
                    })
                    .map(|id| (id, field))
            })
            .collect();
            for (asset, field) in assets {
                crate::schools::south::port::artwork::Store::prepare_contact_qr(
                    &repository,
                    a,
                    asset,
                    self.1.clone(),
                )
                .await
                .map_err(|error| match error {
                    Error::Invalid(message) => Error::Invalid(format!("{field}：{message}")),
                    error => error,
                })?;
            }
        }
        let mut tx = if matches!(c, CustomerCommand::Read) {
            read_transaction(&self.0).await?
        } else {
            crate::media::south::adapter::lifecycle::begin(&self.0).await?
        };
        let result = match c {
            CustomerCommand::Read => {
                auth_read(&mut tx, a, None, "admin").await?;
                customer(&mut tx).await?
            }
            CustomerCommand::Save(v) => {
                auth(&mut tx, a, None, "admin").await?;
                sqlx::query("SELECT pg_advisory_xact_lock(78234610244)")
                    .execute(&mut *tx)
                    .await?;
                let old = customer(&mut tx).await?;
                if old["revision"].as_i64() != Some(v.revision) {
                    return Err(Error::Conflict);
                }
                for (field, asset) in [
                    ("business_asset_id", v.business_asset_id),
                    ("join_asset_id", v.join_asset_id),
                    ("service_asset_id", v.service_asset_id),
                    ("fallback_asset_id", v.fallback_asset_id),
                ] {
                    let Some(id) = asset else { continue };
                    check_image(&mut tx, None, id).await?;
                    if !v.enabled && old[field].as_str() == Some(id.to_string().as_str()) {
                        continue;
                    }
                    let valid = sqlx::query("SELECT f.id FROM file_assets f JOIN operational_media m ON m.id=f.id JOIN contact_qr_validations q ON q.asset_id=f.id AND q.source_hash=f.sha256 WHERE f.id=$1 AND f.state='ready' AND f.school_id IS NULL AND m.school_id IS NULL AND f.purpose='operation_artwork' AND q.policy_version=$2 AND f.size_bytes BETWEEN 1 AND $3 AND f.width BETWEEN 256 AND 1600 AND f.height BETWEEN 256 AND 1600 FOR SHARE OF f,m,q")
                        .bind(id).bind(crate::media::domain::qr::POLICY_VERSION).bind(crate::media::domain::qr::MAX_BYTES as i64).fetch_optional(&mut *tx).await?;
                    require(
                        valid.is_some(),
                        &format!(
                            "{field}：请重新选择或验证静态 PNG/JPEG 二维码，≤512 KiB，短边≥256px、长边≤1600px"
                        ),
                    )?;
                }
                sqlx::query("INSERT INTO customer_config(singleton,enabled,business_asset_id,join_asset_id,service_asset_id,fallback_asset_id,note,revision,updated_by) VALUES(true,$1,$2,$3,$4,$5,$6,1,$7) ON CONFLICT(singleton) DO UPDATE SET enabled=$1,business_asset_id=$2,join_asset_id=$3,service_asset_id=$4,fallback_asset_id=$5,note=$6,revision=customer_config.revision+1,updated_at=now(),updated_by=$7").bind(v.enabled).bind(v.business_asset_id).bind(v.join_asset_id).bind(v.service_asset_id).bind(v.fallback_asset_id).bind(v.note).bind(a.id).execute(&mut *tx).await?;
                let current = customer(&mut tx).await?;
                audit(
                    &mut tx,
                    a,
                    None,
                    "resource.customer.save",
                    Uuid::nil(),
                    json!({"revision":current["revision"],"enabled":current["enabled"]}),
                )
                .await?;
                current
            }
        };
        tx.commit().await?;
        Ok(result)
    }
    async fn customer_contact_image(
        &self,
        actor: &Actor,
        school: Uuid,
        kind: String,
    ) -> Result<Media> {
        self.download(actor, school, MediaRequest::Customer(kind))
            .await
    }
}

impl FeedbackStore for Repository {
    async fn run_feedback(&self, a: &Actor, s: Option<Uuid>, c: FeedbackCommand) -> Result<Value> {
        let mut tx = if matches!(c, FeedbackCommand::List(_) | FeedbackCommand::Get(_)) {
            read_transaction(&self.0).await?
        } else {
            crate::media::south::adapter::lifecycle::begin(&self.0).await?
        };
        let result = match c {
            FeedbackCommand::List(q) => {
                auth_read(&mut tx, a, s, "operation.feedback.read").await?;
                let s = school(s)?;
                let (limit, offset) = q.page().fetch_bounds()?;
                let ids:Vec<Uuid>=sqlx::query_scalar("SELECT c.id FROM cases c LEFT JOIN accounts a ON a.id=c.account_id LEFT JOIN miniapp_users u ON u.account_id=c.account_id WHERE c.school_id=$1 AND c.kind='feedback' AND c.deleted_at IS NULL AND c.content ILIKE '%'||$2||'%' AND c.contact ILIKE '%'||$3||'%' AND ($4='' OR c.feedback_type=$4) AND ($5='' OR c.state=$5) AND (coalesce(u.nickname,a.display_name,'') ILIKE '%'||$6||'%' OR c.account_id::text=$6) AND ($7::timestamptz IS NULL OR c.created_at>=$7) AND ($8::timestamptz IS NULL OR c.created_at<$8) ORDER BY c.created_at DESC,c.id DESC LIMIT $9 OFFSET $10").bind(s).bind(needle(q.search.as_deref())).bind(needle(q.contact.as_deref())).bind(q.feedback_type.unwrap_or_default()).bind(q.status.unwrap_or_default()).bind(needle(q.user.as_deref())).bind(q.starts_at).bind(q.ends_at).bind(limit).bind(offset).fetch_all(&mut *tx).await?;
                let mut rows = Vec::new();
                for id in ids {
                    rows.push(feedback_get(&mut tx, s, id).await?);
                }
                json!(rows)
            }
            FeedbackCommand::Get(id) => {
                auth_read(&mut tx, a, s, "operation.feedback.read").await?;
                feedback_get(&mut tx, school(s)?, id).await?
            }
            FeedbackCommand::Delete { id, revision } => {
                auth(&mut tx, a, s, "operation.feedback.delete").await?;
                let n=sqlx::query("UPDATE cases SET deleted_at=now(),deleted_by=$4,updated_at=now(),revision=revision+1 WHERE school_id=$1 AND id=$2 AND kind='feedback' AND revision=$3 AND deleted_at IS NULL").bind(school(s)?).bind(id).bind(revision).bind(a.id).execute(&mut *tx).await?.rows_affected();
                if n != 1 {
                    return Err(Error::Conflict);
                }
                audit(
                    &mut tx,
                    a,
                    s,
                    "case.feedback.delete",
                    id,
                    json!({"revision":revision}),
                )
                .await?;
                Value::Null
            }
            FeedbackCommand::Submit { input: v, ip } => {
                auth(&mut tx, a, s, "member").await?;
                let s = school(s)?;
                // Per-account transaction lock makes retries deterministic, including mismatching payloads.
                sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,73120))")
                    .bind(a.id.to_string())
                    .execute(&mut *tx)
                    .await?;
                let prior:Option<Value>=sqlx::query_scalar("SELECT to_jsonb(c) FROM cases c WHERE account_id=$1 AND school_id=$2 AND submission_key=$3").bind(a.id).bind(s).bind(v.submission_key).fetch_optional(&mut *tx).await?;
                if let Some(p) = prior {
                    require(
                        p["content"] == v.content
                            && p["contact"] == v.contact
                            && p["feedback_type"] == v.feedback_type
                            && p["images"] == json!(v.images),
                        "提交标识已用于其他反馈",
                    )?;
                    require(p["deleted_at"].is_null(), "反馈已删除")?;
                    json!({"id":p["id"],"submitted":true})
                } else {
                    let count:i64=sqlx::query_scalar("SELECT count(*) FROM cases WHERE account_id=$1 AND created_at>now()-interval '1 minute'").bind(a.id).fetch_one(&mut *tx).await?;
                    require(count < 10, "提交过于频繁，请稍后再试")?;
                    for image in &v.images {
                        let prefix = format!("/api/v1/schools/{s}/media/");
                        let id = image
                            .strip_prefix(&prefix)
                            .and_then(|i| i.parse::<Uuid>().ok())
                            .ok_or_else(|| Error::Invalid("图片必须来自本校上传".into()))?;
                        sqlx::query("SELECT id FROM media_assets WHERE id=$1 AND school_id=$2 AND owner_id=$3 AND EXISTS(SELECT 1 FROM file_assets f WHERE f.id=media_assets.id AND f.purpose='feedback_evidence' AND f.state='ready') FOR UPDATE").bind(id).bind(s).bind(a.id).fetch_optional(&mut *tx).await?.ok_or(Error::Forbidden)?;
                    }
                    let id = Uuid::now_v7();
                    sqlx::query("INSERT INTO cases(id,school_id,account_id,kind,feedback_type,content,contact,images,submission_key,submitted_ip) VALUES($1,$2,$3,'feedback',$4,$5,$6,$7,$8,$9::text::inet)").bind(id).bind(s).bind(a.id).bind(v.feedback_type).bind(v.content).bind(v.contact).bind(json!(v.images)).bind(v.submission_key).bind(ip).execute(&mut *tx).await?;
                    json!({"id":id,"submitted":true})
                }
            }
        };
        tx.commit().await?;
        Ok(result)
    }
    async fn feedback_image(
        &self,
        actor: &Actor,
        school: Uuid,
        case: Uuid,
        media: Uuid,
    ) -> Result<Media> {
        self.download(actor, school, MediaRequest::Feedback { case, media })
            .await
    }
}

impl DisplayStore for Repository {
    async fn display(&self, a: &Actor, s: Option<Uuid>) -> Result<Value> {
        let mut tx = read_transaction(&self.0).await?;
        let result = {
            auth_read(&mut tx, a, s, "member").await?;
            let s = school(s)?;
            let rows = effective_resources_with(&mut *tx, s).await?;
            let cfg = customer(&mut tx).await?;
            let enabled = cfg["enabled"] == true;
            let mut display = json!({"enabled":enabled});
            if enabled {
                display["note"] = cfg["note"].clone();
                display["contact_sources"] = json!({});
                for (kind, key) in [
                    ("business", "business_asset_id"),
                    ("join", "join_asset_id"),
                    ("service", "service_asset_id"),
                ] {
                    let asset = cfg[key].as_str().or(cfg["fallback_asset_id"].as_str());
                    display["contact_sources"][kind] = json!(if cfg[key].as_str().is_some() {
                        "dedicated"
                    } else if asset.is_some() {
                        "fallback"
                    } else {
                        "unavailable"
                    });
                    display[kind] = json!(asset.map(|_| format!(
                        "/api/v1/schools/{s}/customer-images/{kind}?revision={}",
                        cfg["revision"]
                    )));
                }
            }
            let home = services::home_catalog(&mut tx, s).await?;
            let now = chrono::Utc::now();
            let popups = home_popups::candidates(&mut tx, s, now).await?;
            let qrcode = home_popups::legacy_projection(&mut tx, s, &popups)
                .await?
                .or_else(|| rows.iter().find(|row| row["kind"] == "qrcode").cloned());
            let config = home_entries::config(&mut tx, s).await?;
            let entries = home_entries::display(&mut tx, s, &config, now, false).await?;
            json!({"id":"current","server_time":now,"home_entries":entries,"home_popups":popups,"shortcuts":home["shortcuts"],"config_token":home["token"],"qrcode":qrcode,"banners":rows.iter().filter(|r|r["kind"]=="banner").collect::<Vec<_>>(),"customer":display})
        };
        tx.commit().await?;
        Ok(result)
    }
}
