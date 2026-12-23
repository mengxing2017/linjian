use super::*;

pub fn authorize(a: &Actor, school: Option<Uuid>, write: bool) -> Result<()> {
    if !a.is_admin_browser() {
        return Err(Error::Forbidden);
    }
    if let Some(s) = school {
        if !a.has_permission(
            s,
            if write {
                "school.user.status.update"
            } else {
                "school.user.read"
            },
        ) {
            return Err(Error::NotFound);
        }
    } else {
        a.platform()?;
    }
    Ok(())
}
/// Read identity in one MVCC statement; pure reads never lock identity rows.
pub async fn read_user(
    tx: &mut Transaction<'_, Postgres>,
    id: Uuid,
) -> Result<(Option<Uuid>, String, i64)> {
    let row = sqlx::query("SELECT a.bound_school_id,a.lifecycle_state,a.active,linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp()) AS status,u.revision FROM accounts a JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=$1")
        .bind(id).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    if row.get::<String, _>("lifecycle_state") != "active" {
        return Err(Error::Policy("account_cancelled"));
    }
    if !row.get::<bool, _>("active") {
        return Err(Error::Unauthorized);
    }
    Ok((
        row.get("bound_school_id"),
        row.get("status"),
        row.get("revision"),
    ))
}
pub async fn lock_user(
    tx: &mut Transaction<'_, Postgres>,
    id: Uuid,
) -> Result<(Option<Uuid>, String, i64)> {
    lock_user_rows(tx, id, false).await
}
pub async fn banned_error(connection: &mut sqlx::PgConnection, account: Uuid) -> Result<Error> {
    let expiry: Option<DateTime<Utc>> =
        sqlx::query_scalar("SELECT ban_expires_at FROM miniapp_users WHERE account_id=$1")
            .bind(account)
            .fetch_one(connection)
            .await?;
    Ok(expiry.map_or(Error::MiniappBanned, Error::MiniappBannedUntil))
}
async fn lock_user_rows(
    tx: &mut Transaction<'_, Postgres>,
    id: Uuid,
    content_write: bool,
) -> Result<(Option<Uuid>, String, i64)> {
    let account_lock = if content_write {
        "SELECT bound_school_id FROM accounts WHERE id=$1 FOR SHARE"
    } else {
        "SELECT bound_school_id FROM accounts WHERE id=$1 FOR UPDATE"
    };
    let school: Option<Uuid> = sqlx::query_scalar(account_lock)
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(Error::NotFound)?;
    let lifecycle: String = sqlx::query_scalar("SELECT lifecycle_state FROM accounts WHERE id=$1")
        .bind(id)
        .fetch_one(&mut **tx)
        .await?;
    if lifecycle != "active" {
        return Err(Error::Policy("account_cancelled"));
    }
    let row =
        sqlx::query("SELECT linjian_miniapp_status(status,ban_expires_at,statement_timestamp()) AS status,revision FROM miniapp_users WHERE account_id=$1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(Error::NotFound)?;
    Ok((school, row.get("status"), row.get("revision")))
}

pub(super) async fn audit(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    school: Option<Uuid>,
    id: Uuid,
    action: &str,
    detail: Value,
) -> Result<()> {
    sqlx::query("INSERT INTO audit_events(id,school_id,actor_id,action,object_id,detail,request_id) VALUES($1,$2,$3,$4,$5,$6,$7)").bind(Uuid::now_v7()).bind(school).bind(a.id).bind(action).bind(id).bind(detail).bind(&a.request_id).execute(&mut **tx).await?;
    Ok(())
}

/// Validate a pure content read at one MVCC snapshot without locking identity or school rows.
pub async fn guard_read(tx: &mut Transaction<'_, Postgres>, a: &Actor, school: Uuid) -> Result<()> {
    // Authorization and eligibility are evaluated at one snapshot, without
    // making a refresh/ban/school correction wait for a reader to finish.
    let row = sqlx::query("SELECT a.active,a.lifecycle_state,linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp()) AS status,EXISTS(SELECT 1 FROM schools WHERE id=$3 AND active) AS school_active,EXISTS(SELECT 1 FROM sessions se WHERE se.account_id=a.id AND se.token_hash=$2 AND se.kind=$4 AND linjian_session_valid(se)) AS session_valid,EXISTS(SELECT 1 FROM school_memberships WHERE account_id=a.id AND school_id=$3 AND role<>'revoked') AS member FROM accounts a LEFT JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=$1")
        .bind(a.id).bind(&a.session_hash).bind(school).bind(a.session_kind.as_str()).fetch_optional(&mut **tx).await?.ok_or(Error::Unauthorized)?;
    if !row.get::<bool, _>("active") || row.get::<String, _>("lifecycle_state") != "active" {
        return Err(Error::Unauthorized);
    }
    if !a.is_admin_browser() && row.get::<Option<String>, _>("status").as_deref() != Some("normal")
    {
        return Err(Error::MiniappBanned);
    }
    if !row.get::<bool, _>("school_active") {
        return Err(Error::SchoolUnavailable);
    }
    if !row.get::<bool, _>("session_valid")
        || (!a.is_admin_browser() && !row.get::<bool, _>("member"))
    {
        return Err(Error::Unauthorized);
    }
    Ok(())
}
/// Serialize content writes with identity changes; account/profile locks precede school locks.
pub async fn guard_write(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    school: Uuid,
) -> Result<()> {
    guard_write_with_accounts(tx, a, school, &[]).await
}
pub async fn guard_write_with_accounts(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    school: Uuid,
    related_accounts: &[Uuid],
) -> Result<()> {
    if a.is_admin_browser() {
        crate::schools::south::adapter::postgres::permissions::fence(tx, school, false).await?;
        return crate::schools::south::adapter::postgres::profiles::share_active_school(tx, school)
            .await;
    }
    if !related_accounts.is_empty() {
        let mut accounts = related_accounts.to_vec();
        accounts.push(a.id);
        accounts.sort_unstable();
        accounts.dedup();
        for account in accounts {
            sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR SHARE")
                .bind(account)
                .fetch_optional(&mut **tx)
                .await?;
        }
    }
    let (_, status, _) = lock_user_rows(tx, a.id, true).await?;
    if status != "normal" {
        return Err(Error::MiniappBanned);
    }
    crate::schools::south::adapter::postgres::profiles::share_active_school(tx, school).await?;
    let valid:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sessions se JOIN accounts a ON a.id=se.account_id JOIN school_memberships m ON m.account_id=a.id JOIN schools s ON s.id=m.school_id WHERE se.token_hash=$1 AND se.kind='miniapp' AND a.id=$2 AND a.active AND linjian_session_valid(se) AND m.school_id=$3 AND m.role<>'revoked' AND s.active)").bind(&a.session_hash).bind(a.id).bind(school).fetch_one(&mut **tx).await?;
    if !valid {
        return Err(Error::Unauthorized);
    }
    Ok(())
}
/// Writes hold identity locks; pure reads call this within their MVCC snapshot.
pub async fn guard_session(tx: &mut Transaction<'_, Postgres>, a: &Actor) -> Result<()> {
    let valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sessions se JOIN accounts a ON a.id=se.account_id WHERE se.token_hash=$1 AND se.kind='miniapp' AND a.id=$2 AND a.active AND linjian_session_valid(se))")
        .bind(&a.session_hash).bind(a.id).fetch_one(&mut **tx).await?;
    if !valid {
        return Err(Error::Unauthorized);
    }
    Ok(())
}

/// Privacy tightening deliberately bypasses posting status and phone requirements.
/// Revoked sessions, inactive accounts and school membership still cannot write.
pub async fn guard_privacy_write(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    school: Uuid,
) -> Result<()> {
    if a.is_admin_browser() {
        return guard_write(tx, a, school).await;
    }
    lock_user_rows(tx, a.id, true).await?;
    crate::schools::south::adapter::postgres::profiles::share_active_school(tx, school).await?;
    let valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sessions se JOIN accounts a ON a.id=se.account_id JOIN school_memberships m ON m.account_id=a.id WHERE a.id=$1 AND a.active AND se.token_hash=$2 AND se.kind='miniapp' AND linjian_session_valid(se) AND m.school_id=$3 AND m.role<>'revoked')")
        .bind(a.id).bind(&a.session_hash).bind(school).fetch_one(&mut **tx).await?;
    if !valid {
        return Err(Error::Unauthorized);
    }
    Ok(())
}
