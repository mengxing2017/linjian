use super::*;

pub(super) async fn audit(
    tx: &mut Tx<'_>,
    actor: &Actor,
    action: &str,
    id: Uuid,
    detail: Value,
) -> Result<()> {
    crate::audit::south::adapter::postgres::record(tx, actor, Uuid::nil(), action, id, detail).await
}
pub(super) async fn miniapp(tx: &mut Tx<'_>, actor: &Actor) -> Result<Option<Uuid>> {
    if actor.is_admin_browser() {
        return Err(Error::Forbidden);
    }
    let (school, status, _) =
        crate::miniapp_users::south::adapter::postgres::read_user(tx, actor.id).await?;
    if status != "normal" {
        return Err(Error::MiniappBanned);
    }
    crate::miniapp_users::south::adapter::postgres::guard_session(tx, actor).await?;
    Ok(school)
}
pub(super) async fn platform(tx: &mut Tx<'_>, actor: &Actor, review: Option<bool>) -> Result<()> {
    actor.platform()?;
    let valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts a JOIN sessions s ON s.account_id=a.id WHERE a.id=$1 AND a.active AND a.lifecycle_state='active' AND a.platform_admin AND s.token_hash=$2 AND s.kind='admin_browser' AND linjian_session_valid(s))")
        .bind(actor.id).bind(&actor.session_hash).fetch_one(&mut **tx).await?;
    if !valid {
        return Err(Error::Forbidden);
    }
    if let Some(review) = review {
        let permitted: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM dm_official_agents WHERE admin_account_id=$1 AND CASE WHEN $2 THEN can_review ELSE can_contact END)")
            .bind(actor.id).bind(review).fetch_one(&mut **tx).await?;
        if !permitted {
            return Err(Error::Forbidden);
        }
    }
    Ok(())
}
pub(super) async fn lock_accounts(tx: &mut Tx<'_>, mut ids: Vec<Uuid>) -> Result<()> {
    ids.sort();
    ids.dedup();
    for id in ids {
        sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
            .bind(id)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}
pub(super) async fn lock_pair(
    tx: &mut Tx<'_>,
    school: Uuid,
    first: Uuid,
    second: Uuid,
) -> Result<()> {
    crate::schools::south::adapter::postgres::profiles::share_active_school(tx, school).await?;
    let (low, high) = if first < second {
        (first, second)
    } else {
        (second, first)
    };
    sqlx::query("INSERT INTO dm_peer_guards VALUES($1,$2,$3) ON CONFLICT DO NOTHING")
        .bind(school)
        .bind(low)
        .bind(high)
        .execute(&mut **tx)
        .await?;
    sqlx::query("SELECT 1 FROM dm_peer_guards WHERE school_id=$1 AND low_account_id=$2 AND high_account_id=$3 FOR UPDATE").bind(school).bind(low).bind(high).execute(&mut **tx).await?;
    Ok(())
}

pub(super) async fn read_transaction(repo: &Repository) -> Result<Tx<'_>> {
    let mut tx = repo.0.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}
