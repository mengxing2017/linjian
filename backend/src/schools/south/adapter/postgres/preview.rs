//! Shared persistence for short-lived, actor-bound business confirmations.
use crate::business::{Actor, Error, Result, hash, require};
use crate::schools::domain::permissions::{HOME_ENTRY_ARTWORK_CONTEXT, HOME_ENTRY_READ_CONTEXT};
use serde_json::{Value, json};
use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;
/// Read authorization shares the caller's MVCC snapshot and never fences writers.
pub async fn platform_read(tx: &mut Transaction<'_, Postgres>, a: &Actor) -> Result<()> {
    if !a.is_admin_browser() {
        return Err(Error::Forbidden);
    }
    let allowed: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts a JOIN sessions se ON se.account_id=a.id WHERE a.id=$1 AND a.active AND a.lifecycle_state='active' AND a.platform_admin AND se.token_hash=$2 AND se.kind='admin_browser' AND linjian_session_valid(se))")
        .bind(a.id).bind(&a.session_hash).fetch_one(&mut **tx).await?;
    if allowed {
        Ok(())
    } else {
        Err(Error::Forbidden)
    }
}
pub async fn authorize_read(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Option<Uuid>,
    role: &str,
) -> Result<()> {
    if matches!(role, HOME_ENTRY_READ_CONTEXT | HOME_ENTRY_ARTWORK_CONTEXT) {
        return platform_school_read(tx, a, s.ok_or(Error::Forbidden)?).await;
    }
    let Some(school) = s else {
        return platform_read(tx, a).await;
    };
    crate::miniapp_users::south::adapter::postgres::guard_read(tx, a, school).await?;
    if !a.is_admin_browser() {
        return if role == "member" {
            Ok(())
        } else {
            Err(Error::Forbidden)
        };
    }
    let allowed: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts a WHERE a.id=$1 AND (CASE WHEN $3 LIKE '%.%' THEN forum_has_permission(a.id,$2,$3) ELSE a.platform_admin OR EXISTS(SELECT 1 FROM school_memberships m WHERE m.account_id=a.id AND m.school_id=$2 AND (m.role='admin' OR ($3='operator' AND m.role='operator') OR ($3='member' AND m.role<>'revoked'))) END))")
        .bind(a.id).bind(school).bind(role).fetch_one(&mut **tx).await?;
    if allowed {
        Ok(())
    } else {
        Err(Error::Forbidden)
    }
}
pub async fn read_transaction(pool: &sqlx::PgPool) -> Result<Transaction<'static, Postgres>> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}
pub async fn platform(tx: &mut Transaction<'_, Postgres>, a: &Actor) -> Result<()> {
    sqlx::query("SELECT id FROM accounts WHERE id=$1 AND active AND platform_admin FOR SHARE")
        .bind(a.id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(Error::Forbidden)?;
    Ok(())
}
pub(crate) async fn platform_school_read(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    school: Uuid,
) -> Result<()> {
    platform_read(tx, actor).await?;
    crate::miniapp_users::south::adapter::postgres::guard_read(tx, actor, school).await
}

pub(crate) async fn platform_school_write(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    school: Uuid,
) -> Result<()> {
    actor.platform()?;
    super::permissions::fence(tx, school, false).await?;
    platform(tx, actor).await?;
    platform_read(tx, actor).await?;
    super::profiles::share_active_school(tx, school).await
}

pub async fn authorize(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Option<Uuid>,
    role: &str,
) -> Result<()> {
    if role == HOME_ENTRY_ARTWORK_CONTEXT {
        return platform_school_write(tx, a, s.ok_or(Error::Forbidden)?).await;
    }
    if let Some(school) = s {
        super::permissions::fence(tx, school, false).await?;
    }
    if role.contains('.') {
        return if let Some(school) = s {
            super::permissions::authorize(tx, a, school, role).await
        } else {
            a.platform()?;
            platform(tx, a).await
        };
    }
    if a.platform_admin {
        platform(tx, a).await?;
        if let Some(s) = s {
            sqlx::query("SELECT id FROM schools WHERE id=$1 FOR SHARE")
                .bind(s)
                .fetch_optional(&mut **tx)
                .await?
                .ok_or(Error::NotFound)?;
        }
        return Ok(());
    }
    let s = s.ok_or(Error::Forbidden)?;
    sqlx::query("SELECT a.id FROM accounts a JOIN school_memberships m ON m.account_id=a.id JOIN schools s ON s.id=m.school_id WHERE a.id=$1 AND a.active AND s.active AND s.id=$2 AND (m.role='admin' OR ($3='operator' AND m.role='operator') OR ($3='member' AND m.role<>'revoked')) FOR SHARE OF a,m,s").bind(a.id).bind(s).bind(role).fetch_optional(&mut **tx).await?.ok_or(Error::Forbidden)?;
    Ok(())
}
pub async fn create(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Option<Uuid>,
    kind: &str,
    payload: Value,
    dependencies: Value,
) -> Result<Value> {
    let id = Uuid::now_v7();
    let digest=hash(&json!({"id":id,"actor":a.id,"school":s,"kind":kind,"payload":payload,"dependencies":dependencies}).to_string());
    let expiry:chrono::DateTime<chrono::Utc>=sqlx::query_scalar("INSERT INTO product_previews(id,actor_id,school_id,kind,payload,dependencies,digest) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING expires_at").bind(id).bind(a.id).bind(s).bind(kind).bind(&payload).bind(&dependencies).bind(&digest).fetch_one(&mut **tx).await?;
    Ok(json!({"id":id,"digest":digest,"expires_at":expiry,"summary":payload}))
}
pub async fn load(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Option<Uuid>,
    kind: &str,
    id: Uuid,
    digest: &str,
) -> Result<(Value, Value, Option<Value>)> {
    let row=sqlx::query("SELECT payload,dependencies,result,expires_at>now() AS valid,digest FROM product_previews WHERE id=$1 AND actor_id=$2 AND school_id IS NOT DISTINCT FROM $3 AND kind=$4 FOR UPDATE").bind(id).bind(a.id).bind(s).bind(kind).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    require(row.get::<String, _>("digest") == digest, "核对摘要不匹配")?;
    let result = row.get::<Option<Value>, _>("result");
    require(
        result.is_some() || row.get::<bool, _>("valid"),
        "预览已过期，请重新核对",
    )?;
    Ok((row.get("payload"), row.get("dependencies"), result))
}
pub async fn finish(tx: &mut Transaction<'_, Postgres>, id: Uuid, result: &Value) -> Result<()> {
    sqlx::query(
        "UPDATE product_previews SET result=$2,confirmed_at=now() WHERE id=$1 AND result IS NULL",
    )
    .bind(id)
    .bind(result)
    .execute(&mut **tx)
    .await?;
    Ok(())
}
