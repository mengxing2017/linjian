use super::*;
use crate::operations::domain::home_popups::{Command, Configuration, Event};
use chrono::{DateTime, Utc};

const CONFIGURATION: &str = "jsonb_build_object('style', r.popup_style, 'title', r.title,
    'content', r.content, 'image_asset_id', r.image_ref->>'id', 'alt', r.popup_alt,
    'action_label', r.popup_action_label, 'action', r.action, 'priority', r.popup_priority,
    'sort_order', r.sort_order, 'starts_at', r.starts_at, 'ends_at', r.ends_at,
    'strategy', r.popup_strategy, 'interval_days', r.popup_interval_days)";
const ROW: &str = "r.kind='home_popup' AND r.deleted_at IS NULL";
const ELIGIBLE: &str = "r.popup_publication IS NOT NULL AND r.active
    AND (r.starts_at IS NULL OR r.starts_at<=$2) AND (r.ends_at IS NULL OR $2<r.ends_at)
    AND (r.popup_style='text' OR EXISTS (SELECT 1 FROM operational_media m JOIN file_assets f ON f.id=m.id
        WHERE m.id::text=r.image_ref->>'id' AND f.state='ready' AND m.school_id IS NOT DISTINCT FROM r.school_id))";

fn view() -> String {
    format!(
        "jsonb_build_object('id',r.id,'school_id',r.school_id,'revision',r.revision,
        'active',r.active,'publication',r.popup_publication,
        'configuration', CASE WHEN r.popup_publication IS NOT NULL THEN {CONFIGURATION} END,
        'draft',d.configuration)"
    )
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
        let result = execute(&mut tx, &self.1, a, s, c).await?;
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

async fn access(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Option<Uuid>,
    verb: &str,
    read: bool,
) -> Result<()> {
    let permission = format!("operation.popup.{verb}");
    if read {
        auth_read(tx, actor, scope, &permission).await
    } else {
        auth(tx, actor, scope, &permission).await
    }
}

async fn record(
    tx: &mut Transaction<'_, Postgres>,
    scope: Option<Uuid>,
    id: Uuid,
) -> Result<Value> {
    let sql = format!("SELECT {} FROM operation_resources r LEFT JOIN operation_home_popup_drafts d ON d.resource_id=r.id
        WHERE {ROW} AND r.school_id IS NOT DISTINCT FROM $1 AND r.id=$2", view());
    sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
        .bind(scope)
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(Error::NotFound)
}

async fn lock(
    tx: &mut Transaction<'_, Postgres>,
    scope: Option<Uuid>,
    id: Uuid,
    revision: i64,
) -> Result<Value> {
    sqlx::query("SELECT id FROM operation_resources WHERE id=$1 AND school_id IS NOT DISTINCT FROM $2 AND kind='home_popup' AND deleted_at IS NULL FOR UPDATE")
        .bind(id).bind(scope).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    let row = record(tx, scope, id).await?;
    if row["revision"].as_i64() != Some(revision) {
        return Err(Error::Conflict);
    }
    Ok(row)
}

async fn validate_asset(
    tx: &mut Transaction<'_, Postgres>,
    files: &crate::media::south::adapter::filesystem::Files,
    actor: &Actor,
    scope: Option<Uuid>,
    config: &Configuration,
) -> Result<()> {
    if let Some(asset) = config.image_asset_id {
        check_image(tx, scope, asset).await?;
        let valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM file_assets WHERE id=$1 AND state='ready' AND purpose='operation_artwork' AND ($2 OR artwork_permission LIKE 'operation.popup.%'))")
            .bind(asset).bind(actor.platform_admin).fetch_one(&mut **tx).await?;
        if !valid {
            return Err(Error::Forbidden);
        }
        if config.style == "qrcode" {
            check_qr(tx, files, scope, asset).await?;
        }
    }
    Ok(())
}

pub async fn candidates(
    tx: &mut Transaction<'_, Postgres>,
    scope: Uuid,
    at: DateTime<Utc>,
) -> Result<Vec<Value>> {
    let sql = format!("SELECT ({CONFIGURATION} || jsonb_build_object('id',r.id,'school_id',r.school_id,
        'publication',r.popup_publication,'reminder',r.popup_reminder,
        'action_available',r.action->>'page' IS DISTINCT FROM 'post' OR EXISTS(SELECT 1 FROM posts p
            WHERE p.id::text=r.action->>'object_id' AND p.school_id=$1 AND linjian_post_public_at(p,$2)),
        'image_url',CASE WHEN r.image_ref IS NOT NULL THEN '/api/v1/schools/'||$1::uuid||'/home-popup-images/'||r.id||'?revision='||r.popup_publication END))
        - 'image_asset_id' FROM operation_resources r WHERE {ROW} AND {ELIGIBLE} AND (r.school_id=$1 OR r.school_id IS NULL)
        ORDER BY (r.school_id IS NULL),r.popup_priority DESC,r.sort_order DESC,r.id");
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
        .bind(scope)
        .bind(at)
        .fetch_all(&mut **tx)
        .await?)
}

pub async fn image(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Uuid,
    id: Uuid,
    publication: i64,
) -> Result<Uuid> {
    auth_read(tx, actor, Some(scope), "member").await?;
    let sql = format!(
        "SELECT (r.image_ref->>'id')::uuid FROM operation_resources r WHERE {ROW} AND {ELIGIBLE}
        AND (r.school_id=$1 OR r.school_id IS NULL) AND r.id=$3 AND r.image_ref IS NOT NULL
        AND r.popup_publication=$4"
    );
    sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
        .bind(scope)
        .bind(Utc::now())
        .bind(id)
        .bind(publication)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(Error::NotFound)
}

async fn event(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Uuid,
    input: Event,
) -> Result<Value> {
    if actor.session_kind != crate::business::SessionKind::Miniapp {
        return Err(Error::Forbidden);
    }
    auth(tx, actor, Some(scope), "member").await?;
    require(
        matches!(
            input.entry.as_str(),
            "auto" | "announcement" | "school_group"
        ) && matches!(
            input.event_type.as_str(),
            "view" | "action_click" | "close" | "asset_failure"
        ),
        "事件类型无效",
    )?;
    let sql = format!("INSERT INTO operation_home_popup_events(event_id,resource_id,publication,school_id,attempt_id,entry,event_type)
        SELECT $5,r.id,r.popup_publication,$1,$6,$7,$8 FROM operation_resources r
        WHERE {ROW} AND {ELIGIBLE} AND (r.school_id=$1 OR r.school_id IS NULL) AND r.id=$3 AND r.popup_publication=$4
        ON CONFLICT(event_id) DO NOTHING");
    let result = sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(scope)
        .bind(Utc::now())
        .bind(input.resource_id)
        .bind(input.publication)
        .bind(input.event_id)
        .bind(input.attempt_id)
        .bind(input.entry)
        .bind(input.event_type)
        .execute(&mut **tx)
        .await?;
    Ok(json!({"id":input.event_id,"accepted":result.rows_affected()==1}))
}

pub async fn execute(
    tx: &mut Transaction<'_, Postgres>,
    files: &crate::media::south::adapter::filesystem::Files,
    actor: &Actor,
    scope: Option<Uuid>,
    command: Command,
) -> Result<Value> {
    match command {
        Command::List(query) => {
            access(tx, actor, scope, "read", true).await?;
            let scope = if query.defaults { None } else { scope };
            let (limit, offset) = query.page().fetch_bounds()?;
            let sql = format!("SELECT {} FROM operation_resources r LEFT JOIN operation_home_popup_drafts d ON d.resource_id=r.id
                WHERE {ROW} AND r.school_id IS NOT DISTINCT FROM $1
                AND coalesce(d.configuration->>'title',r.title) ILIKE '%'||$2||'%'
                AND ($3='' OR CASE WHEN r.popup_publication IS NULL THEN 'draft' WHEN NOT r.active THEN 'hidden'
                    WHEN r.starts_at>now() THEN 'scheduled' WHEN r.ends_at<=now() THEN 'expired' ELSE 'normal' END=$3)
                ORDER BY r.popup_priority DESC,r.sort_order DESC,r.id LIMIT $4 OFFSET $5", view());
            let rows: Vec<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
                .bind(scope)
                .bind(needle(query.search.as_deref()))
                .bind(query.status.unwrap_or_default())
                .bind(limit)
                .bind(offset)
                .fetch_all(&mut **tx)
                .await?;
            Ok(json!(rows))
        }
        Command::Get(id) => {
            access(tx, actor, scope, "read", true).await?;
            record(tx, scope, id).await
        }
        Command::Statistics(id) => {
            access(tx, actor, scope, "read", true).await?;
            record(tx, scope, id).await?;
            let statistics = sqlx::query_scalar::<_, Value>("SELECT jsonb_build_object('id',$1::uuid,
                'started_at',min(created_at),'items',coalesce(jsonb_agg(to_jsonb(buckets)
                    ORDER BY publication DESC, school_id, entry, event_type),'[]'::jsonb)) FROM (
                    SELECT publication,school_id,entry,event_type,count(*) AS total,min(created_at) AS created_at
                    FROM operation_home_popup_events WHERE resource_id=$1 AND ($2::uuid IS NULL OR school_id=$2)
                    GROUP BY publication,school_id,entry,event_type) buckets")
                .bind(id).bind(scope).fetch_one(&mut **tx).await?;
            Ok(statistics)
        }
        Command::Preview(at) => {
            access(tx, actor, scope, "read", true).await?;
            let scope = school(scope)?;
            let rows = candidates(tx, scope, at).await?;
            let sql = format!("SELECT jsonb_build_object('id',r.id,'title',coalesce(d.configuration->>'title',r.title),
                'reason', CASE WHEN r.popup_publication IS NULL THEN 'draft'
                WHEN NOT r.active THEN 'hidden' WHEN r.starts_at>$2 THEN 'scheduled' WHEN r.ends_at<=$2 THEN 'expired' ELSE 'asset_unavailable' END)
                FROM operation_resources r LEFT JOIN operation_home_popup_drafts d ON d.resource_id=r.id
                WHERE {ROW} AND (r.school_id=$1 OR r.school_id IS NULL) AND NOT ({ELIGIBLE}) ORDER BY r.id");
            let excluded: Vec<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
                .bind(scope)
                .bind(at)
                .fetch_all(&mut **tx)
                .await?;
            Ok(json!({"id":"current","items":rows,"excluded":excluded,"at":at}))
        }
        Command::Draft(id, draft) => {
            access(
                tx,
                actor,
                scope,
                if id.is_some() { "update" } else { "create" },
                false,
            )
            .await?;
            let id = if let Some(id) = id {
                lock(tx, scope, id, draft.revision).await?;
                sqlx::query("UPDATE operation_resources SET revision=revision+1 WHERE id=$1")
                    .bind(id)
                    .execute(&mut **tx)
                    .await?;
                id
            } else {
                require(draft.revision == 0, "新建草稿的版本必须为零")?;
                let id = Uuid::now_v7();
                sqlx::query("INSERT INTO operation_resources(id,school_id,kind,title,active,popup_style,popup_strategy) VALUES ($1,$2,'home_popup',$3,false,$4,'manual')")
                    .bind(id).bind(scope).bind(&draft.configuration.title).bind(&draft.configuration.style).execute(&mut **tx).await?;
                id
            };
            validate_asset(tx, files, actor, scope, &draft.configuration).await?;
            check_action(tx, scope, &draft.configuration.action).await?;
            sqlx::query("INSERT INTO operation_home_popup_drafts(resource_id,image_asset_id,configuration) VALUES ($1,$2,$3)
                ON CONFLICT(resource_id) DO UPDATE SET image_asset_id=EXCLUDED.image_asset_id,configuration=EXCLUDED.configuration")
                .bind(id).bind(draft.configuration.image_asset_id).bind(json!(draft.configuration)).execute(&mut **tx).await?;
            audit(tx, actor, scope, "resource.home_popup.draft", id, json!({})).await?;
            record(tx, scope, id).await
        }
        Command::Publish(id, input) => {
            let create_only = match access(tx, actor, scope, "update", false).await {
                Ok(()) => false,
                Err(Error::Forbidden) => {
                    access(tx, actor, scope, "create", false).await?;
                    true
                }
                Err(error) => return Err(error),
            };
            let row = lock(tx, scope, id, input.revision).await?;
            if create_only && !row["publication"].is_null() {
                return Err(Error::Forbidden);
            }
            let mut config: Configuration =
                serde_json::from_value(row["draft"].clone()).map_err(|_| Error::Conflict)?;
            config.validate()?;
            validate_asset(tx, files, actor, scope, &config).await?;
            check_action(tx, scope, &config.action).await?;
            sqlx::query("UPDATE operation_resources SET title=$2, content=$3, popup_style=$4, image_ref=$5, popup_alt=$6,
                popup_action_label=$7, action=$8, popup_priority=$9, sort_order=$10, starts_at=$11, ends_at=$12,
                popup_strategy=$13, popup_interval_days=$14, popup_reminder=popup_reminder+CASE WHEN $15 AND popup_publication IS NOT NULL THEN 1 ELSE 0 END,
                active=CASE WHEN popup_publication IS NULL THEN true ELSE active END,
                popup_publication=coalesce(popup_publication,0)+1,revision=revision+1 WHERE id=$1")
                .bind(id).bind(&config.title).bind(&config.content).bind(&config.style)
                .bind(config.image_asset_id.map(|id| json!({"kind":"asset","id":id}))).bind(&config.alt).bind(&config.action_label)
                .bind(json!(config.action)).bind(config.priority).bind(config.sort_order).bind(config.starts_at).bind(config.ends_at)
                .bind(&config.strategy).bind(config.interval_days).bind(input.remind_again).execute(&mut **tx).await?;
            sqlx::query("DELETE FROM operation_home_popup_drafts WHERE resource_id=$1")
                .bind(id)
                .execute(&mut **tx)
                .await?;
            let current = record(tx, scope, id).await?;
            let snapshot = json!({"publication":current["publication"],"configuration":current["configuration"],"image_ref":config.image_asset_id.map(|id|json!({"kind":"asset","id":id}))});
            sqlx::query("INSERT INTO operation_resource_publications(id,resource_id,school_id,actor_id,snapshot) VALUES($1,$2,$3,$4,$5)")
                .bind(Uuid::now_v7()).bind(id).bind(scope).bind(actor.id).bind(snapshot).execute(&mut **tx).await?;
            audit(
                tx,
                actor,
                scope,
                "resource.home_popup.publish",
                id,
                json!({"publication":current["publication"]}),
            )
            .await?;
            Ok(current)
        }
        Command::Visibility(id, input) => {
            access(tx, actor, scope, "update", false).await?;
            let row = lock(tx, scope, id, input.revision).await?;
            require(!row["publication"].is_null(), "请先发布有效内容")?;
            sqlx::query("UPDATE operation_resources SET active=$2,revision=revision+1 WHERE id=$1")
                .bind(id)
                .bind(input.active)
                .execute(&mut **tx)
                .await?;
            audit(
                tx,
                actor,
                scope,
                "resource.home_popup.visibility",
                id,
                json!({"active":input.active}),
            )
            .await?;
            record(tx, scope, id).await
        }
        Command::Delete(id, revision) => {
            access(tx, actor, scope, "delete", false).await?;
            lock(tx, scope, id, revision).await?;
            sqlx::query("UPDATE operation_resources SET active=false,deleted_at=now(),revision=revision+1 WHERE id=$1").bind(id).execute(&mut **tx).await?;
            sqlx::query("DELETE FROM operation_home_popup_drafts WHERE resource_id=$1")
                .bind(id)
                .execute(&mut **tx)
                .await?;
            audit(
                tx,
                actor,
                scope,
                "resource.home_popup.delete",
                id,
                json!({}),
            )
            .await?;
            Ok(json!({"id":id}))
        }
        Command::Event(input) => event(tx, actor, school(scope)?, input).await,
    }
}
