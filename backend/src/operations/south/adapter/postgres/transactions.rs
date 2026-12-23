use super::*;

pub(super) fn school(s: Option<Uuid>) -> Result<Uuid> {
    s.ok_or(Error::Forbidden)
}
pub(super) async fn auth_read(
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

pub(super) async fn read_transaction(pool: &PgPool) -> Result<Transaction<'static, Postgres>> {
    let mut tx = pool.begin().await?;
    // Configuration tokens and their resources must come from one MVCC snapshot.
    // READ ONLY also prevents a future GET from silently reintroducing writes/row locks.
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}

pub(super) async fn auth(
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
pub(super) async fn audit(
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
