use super::*;

pub(super) fn same_time(value: &Value, time: DateTime<Utc>) -> bool {
    value
        .as_str()
        .and_then(|value| value.parse::<DateTime<Utc>>().ok())
        .is_some_and(|prior| prior.timestamp_micros() == time.timestamp_micros())
}

pub(super) async fn revision(
    tx: &mut Transaction<'_, Postgres>,
    scope: Option<Uuid>,
    lock: bool,
) -> Result<i64> {
    let id = scope.unwrap_or(Uuid::nil());
    if lock {
        sqlx::query("INSERT INTO operation_config_revisions(id) VALUES($1) ON CONFLICT DO NOTHING")
            .bind(id)
            .execute(&mut **tx)
            .await?;
    }
    let suffix = if lock { " FOR UPDATE" } else { "" };
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT revision FROM operation_config_revisions WHERE id=$1{suffix}"
    )))
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .unwrap_or(0))
}

pub(super) async fn token(
    tx: &mut Transaction<'_, Postgres>,
    scope: Option<Uuid>,
) -> Result<String> {
    let global = revision(tx, None, false).await?;
    let local = if scope.is_some() {
        revision(tx, scope, false).await?
    } else {
        0
    };
    Ok(format!("{global}:{local}"))
}

pub(super) async fn bump(tx: &mut Transaction<'_, Postgres>, scope: Option<Uuid>) -> Result<()> {
    sqlx::query("UPDATE operation_config_revisions SET revision=revision+1 WHERE id=$1")
        .bind(scope.unwrap_or(Uuid::nil()))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

pub(super) async fn manage_auth(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Option<Uuid>,
    writing: bool,
) -> Result<()> {
    actor.platform()?;
    if writing {
        if let Some(school) = scope {
            crate::schools::south::adapter::postgres::permissions::fence(tx, school, false).await?;
        }
        auth(tx, actor, None, "platform").await?;
    }
    auth_read(tx, actor, None, "platform").await?;
    if let Some(school) = scope {
        if writing {
            crate::miniapp_users::south::adapter::postgres::guard_write(tx, actor, school).await?;
        } else {
            crate::miniapp_users::south::adapter::postgres::guard_read(tx, actor, school).await?;
        }
    }
    Ok(())
}

pub(super) fn table(entity: &str) -> Result<&'static str> {
    match entity {
        "home-shortcuts" => Ok("operation_resources"),
        _ => Err(Error::NotFound),
    }
}
