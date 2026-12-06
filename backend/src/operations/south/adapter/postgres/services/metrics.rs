use super::*;

pub(super) async fn metric(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Uuid,
    value: MetricInput,
) -> Result<Value> {
    auth(tx, actor, Some(scope), "member").await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,73121))")
        .bind(actor.id.to_string())
        .execute(&mut **tx)
        .await?;
    let prior: Option<Value> =
        sqlx::query_scalar("SELECT to_jsonb(e) FROM operation_metric_events e WHERE event_id=$1")
            .bind(value.event_id)
            .fetch_optional(&mut **tx)
            .await?;
    if let Some(prior) = prior {
        if !(prior["account_id"] == actor.id.to_string()
            && prior["school_id"] == scope.to_string()
            && prior["resource_id"] == value.resource_id.to_string()
            && prior["event_type"] == value.event_type
            && prior["display_cycle"] == value.display_cycle.to_string()
            && prior["channel"] == json!(value.channel)
            && prior["target_version_id"] == json!(value.target_version_id)
            && prior["placement"] == value.placement
            && prior["attempt_id"] == json!(value.attempt_id)
            && same_time(&prior["occurred_at"], value.occurred_at))
        {
            return Err(Error::Conflict);
        }
        return Ok(json!({"id":value.event_id,"accepted":true}));
    }
    let kind: String = sqlx::query_scalar("SELECT kind FROM operation_resources WHERE id=$1")
        .bind(value.resource_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(Error::NotFound)?;
    let selected = if kind == "shortcut" {
        selected(tx, scope, value.resource_id).await?
    } else {
        effective_resources_for_metrics(tx, scope, value.resource_id).await?
    };
    if kind == "shortcut" && value.event_type == "click" {
        require(
            selected["action"]["kind"] != "none",
            "仅说明入口不产生访问点击",
        )?;
    }
    require(
        if kind == "banner" {
            value.placement == "home_banner"
        } else {
            value.placement != "home_banner"
        },
        "展示位置与资源类型不一致",
    )?;
    if kind == "shortcut"
        && value.event_type == "click"
        && selected["action"]["kind"] == "target_channel"
    {
        require(
            selected["action"]["version_id"] == json!(value.target_version_id)
                && selected["channels"].as_array().is_some_and(|items| {
                    items.iter().any(|item| item["key"] == json!(value.channel))
                }),
            "点击渠道或目标版本无效",
        )?;
    } else {
        require(
            value.channel.is_none() && value.target_version_id.is_none(),
            "此事件不允许渠道字段",
        )?;
    }
    let count:i64=sqlx::query_scalar("SELECT count(*) FROM operation_metric_events WHERE account_id=$1 AND created_at>now()-interval '1 minute'").bind(actor.id).fetch_one(&mut **tx).await?;
    if count >= 120 {
        return Err(Error::RateLimited);
    }
    let dimensions = json!({"title":selected["title"],"provider":selected["disclosure"]["provider"],"partner_id":selected["disclosure"]["partner_id"],"kind":kind,"placement":value.placement,"is_alternative":value.channel.is_some() && selected["action"]["channel"]!=json!(value.channel),"category_id":selected["category_id"],"cooperation":selected["cooperation"],"cooperation_id":selected["cooperation_id"],"channel_kind":selected["channels"].as_array().and_then(|items| items.iter().find(|item| item["key"]==json!(value.channel))).map(|item| item["action"]["kind"].clone())});
    let inserted=sqlx::query("INSERT INTO operation_metric_events(event_id,resource_id,school_id,account_id,event_type,display_cycle,occurred_at,channel,target_version_id,dimensions,placement,attempt_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING").bind(value.event_id).bind(value.resource_id).bind(scope).bind(actor.id).bind(&value.event_type).bind(value.display_cycle).bind(value.occurred_at).bind(&value.channel).bind(value.target_version_id).bind(&dimensions).bind(&value.placement).bind(value.attempt_id).execute(&mut **tx).await?.rows_affected();
    if inserted == 0 {
        let raced: Option<Value> = sqlx::query_scalar(
            "SELECT to_jsonb(e) FROM operation_metric_events e WHERE event_id=$1",
        )
        .bind(value.event_id)
        .fetch_optional(&mut **tx)
        .await?;
        if raced.is_none() && value.event_type == "click" {
            return Err(Error::Conflict);
        }
        if let Some(prior) = raced
            && !(prior["account_id"] == actor.id.to_string()
                && prior["school_id"] == scope.to_string()
                && prior["resource_id"] == value.resource_id.to_string()
                && prior["event_type"] == value.event_type
                && prior["display_cycle"] == value.display_cycle.to_string()
                && prior["channel"] == json!(value.channel)
                && prior["target_version_id"] == json!(value.target_version_id)
                && prior["placement"] == value.placement
                && prior["attempt_id"] == json!(value.attempt_id)
                && same_time(&prior["occurred_at"], value.occurred_at))
        {
            return Err(Error::Conflict);
        }
    }
    if inserted == 1 {
        let column = if value.event_type == "view" {
            "views"
        } else {
            "clicks"
        };
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "UPDATE operation_resources SET {column}={column}+1 WHERE id=$1"
        )))
        .bind(value.resource_id)
        .execute(&mut **tx)
        .await?;
        sqlx::query(sqlx::AssertSqlSafe(format!("INSERT INTO operation_daily_metrics(school_id,day,resource_id,channel,target_version,dimensions,dimension_key,{column}) VALUES($1,($2 AT TIME ZONE 'Asia/Shanghai')::date,$3,$4,$5,$6,$7,1) ON CONFLICT(school_id,day,resource_id,channel,target_version,dimension_key) DO UPDATE SET {column}=operation_daily_metrics.{column}+1"))).bind(scope).bind(value.occurred_at).bind(value.resource_id).bind(value.channel.unwrap_or_default()).bind(value.target_version_id.map(|id|id.to_string()).unwrap_or_default()).bind(&dimensions).bind(crate::business::hash(&dimensions.to_string())).execute(&mut **tx).await?;
    }
    Ok(json!({"id":value.event_id,"accepted":true}))
}

pub(super) async fn effective_resources_for_metrics(
    tx: &mut Transaction<'_, Postgres>,
    scope: Uuid,
    id: Uuid,
) -> Result<Value> {
    crate::operations::south::adapter::postgres::effective_resources_with(&mut **tx, scope)
        .await?
        .into_iter()
        .find(|row| row["id"] == id.to_string() && row["kind"] == "banner")
        .ok_or(Error::NotFound)
}

pub(super) async fn outcome(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Uuid,
    value: OutcomeInput,
) -> Result<Value> {
    auth(tx, actor, Some(scope), "member").await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,73121))")
        .bind(actor.id.to_string())
        .execute(&mut **tx)
        .await?;
    let click=sqlx::query("SELECT * FROM operation_metric_events WHERE event_id=$1 AND school_id=$2 AND account_id=$3 AND event_type='click' AND channel IS NOT NULL FOR SHARE").bind(value.click_id).bind(scope).bind(actor.id).fetch_optional(&mut **tx).await?.ok_or(Error::Policy("click_not_received"))?;
    require(
        click.get::<Option<Uuid>, _>("attempt_id") == Some(value.attempt_id),
        "结果 attempt 与关联点击不一致",
    )?;
    let prior: Option<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(e) FROM operation_action_events e WHERE (click_id=$1 AND stage=$3) OR event_id=$2",
    )
    .bind(value.click_id)
    .bind(value.event_id)
    .bind(&value.stage)
    .fetch_optional(&mut **tx)
    .await?;
    if let Some(prior) = prior {
        if prior["event_id"] != value.event_id.to_string()
            || prior["click_id"] != value.click_id.to_string()
            || prior["outcome"] != value.outcome
            || prior["stage"] != value.stage
            || prior["attempt_id"] != value.attempt_id.to_string()
            || !same_time(&prior["occurred_at"], value.occurred_at)
        {
            return Err(Error::Conflict);
        }
        return Ok(json!({"id":value.event_id,"accepted":true}));
    }
    let occurred: DateTime<Utc> = click.get("occurred_at");
    require(
        value.occurred_at >= occurred && value.occurred_at - occurred <= chrono::Duration::days(7),
        "阶段结果时间无效",
    )?;
    let dimensions: Value = click.get("dimensions");
    let allowed = match (dimensions["channel_kind"].as_str(), value.stage.as_str()) {
        (Some("copy_link"), "clipboard_api") => {
            matches!(value.outcome.as_str(), "copy_success" | "fail")
        }
        (Some("qr_code"), "qr_display") => {
            matches!(value.outcome.as_str(), "qr_displayed" | "fail")
        }
        (Some("mini_program" | "web_view"), "navigation_api") => {
            matches!(value.outcome.as_str(), "api_success" | "cancel" | "fail")
        }
        (Some("web_view"), "webview_load") => {
            matches!(value.outcome.as_str(), "webview_loaded" | "webview_failed")
        }
        _ => false,
    };
    require(allowed, "阶段结果与渠道不一致")?;
    sqlx::query("INSERT INTO operation_action_events(event_id,click_id,outcome,occurred_at,stage,attempt_id) VALUES($1,$2,$3,$4,$5,$6)").bind(value.event_id).bind(value.click_id).bind(&value.outcome).bind(value.occurred_at).bind(&value.stage).bind(value.attempt_id).execute(&mut **tx).await?;
    let version: Option<Uuid> = click.get("target_version_id");
    sqlx::query(sqlx::AssertSqlSafe(format!("UPDATE operation_daily_metrics SET {column}={column}+1 WHERE school_id=$1 AND day=($2 AT TIME ZONE 'Asia/Shanghai')::date AND resource_id=$3 AND channel=$4 AND target_version=$5 AND dimension_key=$6",column=value.outcome))).bind(scope).bind(occurred).bind(click.get::<Uuid,_>("resource_id")).bind(click.get::<String,_>("channel")).bind(version.map(|id|id.to_string()).unwrap_or_default()).bind(crate::business::hash(&dimensions.to_string())).execute(&mut **tx).await?;
    Ok(json!({"id":value.event_id,"accepted":true}))
}

pub(super) async fn record_metric(
    context: CommandContext<'_, '_>,
    value: MetricInput,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    metric(tx, actor, school(scope)?, value).await
}

pub(super) async fn record_outcome(
    context: CommandContext<'_, '_>,
    value: OutcomeInput,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    outcome(tx, actor, school(scope)?, value).await
}
