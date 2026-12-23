use super::*;

pub(super) fn needle(s: Option<&str>) -> String {
    s.unwrap_or("")
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}
pub(super) const RESOURCE_VIEW: &str = "SELECT to_jsonb(r)||jsonb_build_object('school_name',coalesce(s.name,'平台默认'),'needs_repair',(char_length(btrim(r.title)) NOT BETWEEN 1 AND 100 OR (r.kind='qrcode' AND char_length(r.content)>255) OR NOT EXISTS(SELECT 1 FROM operational_media m WHERE m.id::text=r.image_ref->>'id' AND m.school_id IS NOT DISTINCT FROM r.school_id)),'image_url',CASE WHEN r.image_ref IS NULL THEN NULL ELSE CASE WHEN r.school_id IS NULL THEN '/api/v1/platform/resource-artwork/'||(r.image_ref->>'id') ELSE '/api/v1/schools/'||r.school_id||'/operations-images/'||r.id END END) FROM operation_resources r LEFT JOIN schools s ON s.id=r.school_id";
async fn resource_get(
    tx: &mut Transaction<'_, Postgres>,
    s: Option<Uuid>,
    kind: &str,
    id: Uuid,
) -> Result<Value> {
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!("{RESOURCE_VIEW} WHERE r.school_id IS NOT DISTINCT FROM $1 AND (r.kind=$2 OR ($2='qrcode' AND r.kind='home_popup' AND r.popup_style='qrcode' AND r.popup_publication IS NOT NULL AND r.popup_strategy IN ('always','daily','interval'))) AND r.id=$3 AND r.deleted_at IS NULL"))).bind(s).bind(kind).bind(id).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)
}
pub(super) async fn check_action(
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
pub(super) async fn effective_resources_with<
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
