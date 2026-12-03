use super::*;

pub(super) async fn catalog(context: CommandContext<'_, '_>) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth_read(tx, actor, Some(scope), "member").await?;
    let rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',m.id,'name',m.name,'ad_unit_id',m.ad_unit_id,'format',m.format,'reward_scene',m.reward_scene) FROM marketing_slots m JOIN school_marketing_settings s ON s.slot_id=m.id AND s.school_id=$1 WHERE m.active AND s.enabled ORDER BY m.id").bind(scope).fetch_all(&mut **tx).await?;
    Ok(json!({"id":"current","items":rows}))
}

pub(super) async fn settings(context: CommandContext<'_, '_>) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth_read(tx, actor, Some(scope), "operation.marketing.read").await?;
    let rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',m.id,'name',m.name,'format',m.format,'available',m.active,'enabled',coalesce(s.enabled,false),'revision',coalesce(s.revision,0)) FROM marketing_slots m LEFT JOIN school_marketing_settings s ON s.slot_id=m.id AND s.school_id=$1 ORDER BY m.id").bind(scope).fetch_all(&mut **tx).await?;
    Ok(json!({"id":"current","items":rows}))
}

pub(super) async fn record_event(
    context: CommandContext<'_, '_>,
    value: MarketingEvent,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth(tx, actor, Some(scope), "member").await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,73121))")
        .bind(actor.id.to_string())
        .execute(&mut **tx)
        .await?;
    let previous: Option<Value> =
        sqlx::query_scalar("SELECT to_jsonb(e) FROM marketing_events e WHERE event_id=$1")
            .bind(value.event_id)
            .fetch_optional(&mut **tx)
            .await?;
    if let Some(previous) = previous {
        if previous["account_id"] != actor.id.to_string()
            || previous["school_id"] != scope.to_string()
            || previous["slot_id"] != value.slot_id.to_string()
            || previous["event_type"] != value.event_type
            || !same_time(&previous["occurred_at"], value.occurred_at)
        {
            return Err(Error::Conflict);
        }
    } else {
        sqlx::query("SELECT m.id FROM marketing_slots m JOIN school_marketing_settings s ON s.slot_id=m.id AND s.school_id=$2 WHERE m.id=$1 AND m.active AND s.enabled FOR SHARE OF m,s").bind(value.slot_id).bind(scope).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
        let count:i64=sqlx::query_scalar("SELECT count(*) FROM marketing_events WHERE account_id=$1 AND created_at>now()-interval '1 minute'").bind(actor.id).fetch_one(&mut **tx).await?;
        if count >= 60 {
            return Err(Error::RateLimited);
        }
        sqlx::query("INSERT INTO marketing_events(event_id,slot_id,school_id,account_id,event_type,occurred_at) VALUES($1,$2,$3,$4,$5,$6)").bind(value.event_id).bind(value.slot_id).bind(scope).bind(actor.id).bind(value.event_type).bind(value.occurred_at).execute(&mut **tx).await?;
    }
    Ok(json!({"id":value.event_id,"accepted":true}))
}

pub(super) async fn save_setting(
    context: CommandContext<'_, '_>,
    id: Uuid,
    expected: i64,
    enabled: bool,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth(tx, actor, Some(scope), "operation.marketing.update").await?;
    revision(tx, None, true).await?;
    revision(tx, Some(scope), true).await?;
    sqlx::query("SELECT id FROM marketing_slots WHERE id=$1 AND active FOR SHARE")
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(Error::NotFound)?;
    let current: Option<i64> = sqlx::query_scalar(
        "SELECT revision FROM school_marketing_settings WHERE school_id=$1 AND slot_id=$2",
    )
    .bind(scope)
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    if current.unwrap_or(0) != expected {
        return Err(Error::Conflict);
    }
    sqlx::query("INSERT INTO school_marketing_settings(id,school_id,slot_id,enabled) VALUES($1,$2,$3,$4) ON CONFLICT(school_id,slot_id) DO UPDATE SET enabled=$4,revision=school_marketing_settings.revision+1").bind(Uuid::now_v7()).bind(scope).bind(id).bind(enabled).execute(&mut **tx).await?;
    bump(tx, Some(scope)).await?;
    audit(
        tx,
        actor,
        Some(scope),
        "operation.marketing.setting",
        id,
        json!({"enabled":enabled}),
    )
    .await?;
    Ok(json!({"id":id,"revision":expected+1,"enabled":enabled}))
}
