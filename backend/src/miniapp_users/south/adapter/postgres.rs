use crate::{
    business::{Actor, Error, Result, require, text},
    miniapp_users::{
        domain::*,
        south::port::{ProfileStore, RegistrationStore},
    },
};
use chrono::{DateTime, TimeDelta, Utc};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;
pub mod phone;
pub mod registration;
pub mod school_binding;
#[derive(Clone)]
pub struct Repository(pub PgPool);
const VIEW: &str = "SELECT u.account_id AS id,a.lifecycle_state,CASE WHEN u.avatar_asset_id IS NOT NULL THEN '/api/v1/miniapp/avatar-assets/'||u.avatar_asset_id WHEN a.lifecycle_state='active' AND u.default_avatar_key IS NOT NULL THEN '/api/v1/miniapp/default-avatar-assets/'||u.default_avatar_key ELSE NULL END AS avatar_url,u.avatar_asset_id,u.nickname,a.account_kind,u.mobile,coalesce((SELECT status FROM miniapp_phone_bindings WHERE account_id=u.account_id),'unverified') AS phone_status,a.bound_school_id AS school_id,s.name AS school_name,(SELECT count(*) FROM posts p WHERE p.author_id=u.account_id AND p.school_id=a.bound_school_id AND p.visibility<>'deleted') AS post_count,u.created_at,linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp()) AS status,CASE WHEN u.ban_expires_at>statement_timestamp() THEN u.ban_id END AS ban_id,CASE WHEN u.ban_expires_at>statement_timestamp() THEN u.ban_expires_at END AS ban_expires_at,u.revision FROM miniapp_users u JOIN accounts a ON a.id=u.account_id LEFT JOIN schools s ON s.id=a.bound_school_id";
fn decode(v: Value) -> Result<UserView> {
    serde_json::from_value(v).map_err(|_| Error::Unavailable)
}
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
impl RegistrationStore for Repository {
    async fn register(&self, app: &str, openid: &str) -> Result<Uuid> {
        self.register_with_random(
            app,
            openid,
            super::registration_random::RegistrationRandom::new,
        )
        .await
    }
}
impl ProfileStore for Repository {
    async fn profile(&self, actor: &Actor, input: ProfileInput) -> Result<UserView> {
        Repository::profile(self, actor, input).await
    }
    async fn own(&self, id: Uuid) -> Result<UserView> {
        let v = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT to_jsonb(v) FROM ({VIEW} WHERE u.account_id=$1) v"
        )))
        .bind(id)
        .fetch_optional(&self.0)
        .await?
        .ok_or(Error::NotFound)?;
        decode(v)
    }
}
impl Repository {
    pub async fn list(&self, a: &Actor, school: Option<Uuid>, q: &Query) -> Result<Vec<UserView>> {
        authorize(a, school, false)?;
        let (size, offset) = q.bounds()?;
        let order = q.order()?;
        if school.is_some() && (q.school_id.is_some() || q.unbound.is_some()) {
            return Err(Error::Invalid("学校范围不可覆盖".into()));
        }
        let scope = school.or(q.school_id);
        let sql = format!(
            "SELECT to_jsonb(v) FROM ({VIEW} WHERE ($1::uuid IS NULL OR a.bound_school_id=$1) AND (NOT $2 OR a.bound_school_id IS NULL) AND ($3::text IS NULL OR linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())=$3) AND ($4::text IS NULL OR u.nickname ILIKE '%'||$4||'%') AND ($5::text IS NULL OR u.mobile LIKE '%'||$5||'%') AND ($6::timestamptz IS NULL OR u.created_at>=$6) AND ($7::timestamptz IS NULL OR u.created_at<=$7) AND a.account_kind=coalesce($10,'ordinary') ORDER BY {order} LIMIT $8 OFFSET $9) v"
        );
        let rows: Vec<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
            .bind(scope)
            .bind(q.unbound.unwrap_or(false))
            .bind(&q.status)
            .bind(&q.search)
            .bind(&q.mobile)
            .bind(q.created_from)
            .bind(q.created_to)
            .bind(size + 1)
            .bind(offset)
            .bind(&q.account_kind)
            .fetch_all(&self.0)
            .await?;
        rows.into_iter().map(decode).collect()
    }
    pub async fn detail(&self, a: &Actor, school: Option<Uuid>, id: Uuid) -> Result<UserView> {
        authorize(a, school, false)?;
        let mut v = self.own(id).await?;
        if school.is_some() && v.school_id != school {
            return Err(Error::NotFound);
        }
        let records:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('created_at',created_at,'actor_id',actor_id,'action',action,'reason',detail->>'reason','from',detail->>'from','to',detail->>'to','operation',detail->>'operation','ban_id',detail->>'ban_id','previous_ban_expires_at',detail->>'previous_ban_expires_at','ban_expires_at',detail->>'ban_expires_at') FROM audit_events WHERE object_id=$1 AND action='miniapp_user.status' AND ($2 OR school_id=$3) ORDER BY created_at DESC,id DESC LIMIT 50").bind(id).bind(a.platform_admin).bind(school).fetch_all(&self.0).await?;
        v.history = Some(records);
        Ok(v)
    }
    pub async fn status(
        &self,
        a: &Actor,
        school: Option<Uuid>,
        id: Uuid,
        v: StatusInput,
    ) -> Result<()> {
        authorize(a, school, true)?;
        v.validate()?;
        let reason = reason(&v.reason)?;
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::identity::south::adapter::postgres::lifecycle::lock_account_identity(&mut tx, id)
            .await?;
        if let Some(school) = school {
            crate::schools::south::adapter::postgres::permissions::authorize(
                &mut tx,
                a,
                school,
                "school.user.status.update",
            )
            .await?;
        }
        let (bound, _, revision) = lock_user(&mut tx, id).await?;
        if school.is_some() && bound != school {
            return Err(Error::NotFound);
        }
        if v.revision != revision {
            return Err(Error::Conflict);
        }
        let (status, previous_id, previous_expiry, checked_at): (String, Option<Uuid>, Option<DateTime<Utc>>, DateTime<Utc>) =
            sqlx::query_as("SELECT linjian_miniapp_status(status,ban_expires_at,statement_timestamp()),ban_id,ban_expires_at,statement_timestamp() FROM miniapp_users WHERE account_id=$1")
                .bind(id).fetch_one(&mut *tx).await?;
        use crate::identity::south::adapter::postgres::lifecycle;
        let (ban_id, expiry, operation) = match v.operation {
            Some(BanOperation::Ban) if status == "normal" => {
                let ban_id = Uuid::now_v7();
                let expiry =
                    checked_at + TimeDelta::seconds(v.duration_seconds.ok_or(Error::Conflict)?);
                lifecycle::ensure_timed_block(&mut tx, id, Some(a.id), &reason, ban_id, expiry)
                    .await?;
                lifecycle::revoke_credentials(&mut tx, id).await?;
                (Some(ban_id), Some(expiry), "ban")
            }
            Some(BanOperation::Adjust) if status == "banned" && v.ban_id == previous_id => {
                let expiry = v.ban_expires_at.ok_or(Error::Conflict)?;
                require(
                    expiry > checked_at && expiry <= checked_at + TimeDelta::days(MAX_BAN_DAYS),
                    "封禁到期时间超出允许范围",
                )?;
                lifecycle::update_timed_block(
                    &mut tx,
                    previous_id.ok_or(Error::Conflict)?,
                    a.id,
                    &reason,
                    Some(expiry),
                )
                .await?;
                (previous_id, Some(expiry), "adjust")
            }
            Some(BanOperation::Unban) | None
                if v.status == "normal" && status == "banned" && v.ban_id == previous_id =>
            {
                if let Some(ban_id) = previous_id {
                    lifecycle::update_timed_block(&mut tx, ban_id, a.id, &reason, None).await?;
                }
                (None, None, "unban")
            }
            None if v.status == "normal" && status == "normal" && previous_id.is_none() => {
                tx.commit().await?;
                return Ok(());
            }
            None if v.status == "banned" && previous_id.is_none() => {
                lifecycle::ensure_block(&mut tx, id, Some(a.id), &reason, "account_ban").await?;
                lifecycle::revoke_credentials(&mut tx, id).await?;
                if status == "banned" {
                    tx.commit().await?;
                    return Ok(());
                }
                (None, None, "ban")
            }
            _ => return Err(Error::Conflict),
        };
        sqlx::query("UPDATE miniapp_users SET status=$2,revision=revision+1,updated_at=$7,status_reason=$3,status_changed_at=$7,status_changed_by=$4,ban_id=$5,ban_expires_at=$6 WHERE account_id=$1")
            .bind(id).bind(&v.status).bind(&reason).bind(a.id).bind(ban_id).bind(expiry).bind(checked_at).execute(&mut *tx).await?;
        crate::identity::south::adapter::postgres::Repository::revoke_account_in(
            &mut tx,
            id,
            "user_status_changed",
        )
        .await?;
        sqlx::query("DELETE FROM sessions WHERE account_id=$1 AND kind='miniapp'")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        audit(
            &mut tx,
            a,
            bound,
            id,
            "miniapp_user.status",
            json!({"from":status,"to":v.status,"reason":reason,"operation":operation,
                "ban_id":ban_id.or(previous_id),"previous_ban_expires_at":previous_expiry,"ban_expires_at":expiry}),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn profile(&self, a: &Actor, v: ProfileInput) -> Result<UserView> {
        require(!a.is_admin_browser(), "请使用小程序身份")?;
        let nickname = text(&v.nickname, 1, 100)?;
        require(
            v.default_avatar_key.is_none() || v.avatar_asset_id.is_none(),
            "请只选择一种头像",
        )?;
        if let Some(key) = &v.default_avatar_key {
            crate::media::default_avatars::bytes(key)
                .map_err(|_| Error::Invalid("系统头像无效".into()))?;
        }
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        let (school, status, revision) = lock_user(&mut tx, a.id).await?;
        if status != "normal" {
            return Err(Error::MiniappBanned);
        }
        guard_session(&mut tx, a).await?;
        if revision != v.revision {
            return Err(Error::Conflict);
        }
        if let Some(asset) = v.avatar_asset_id {
            let exists = sqlx::query_scalar::<_, Uuid>(
                "SELECT id FROM miniapp_avatar_assets WHERE id=$1 AND owner_id=$2 FOR KEY SHARE",
            )
            .bind(asset)
            .bind(a.id)
            .fetch_optional(&mut *tx)
            .await?
            .is_some();
            require(exists, "头像不属于当前用户")?;
        }
        sqlx::query("UPDATE miniapp_users SET nickname=$2,avatar_asset_id=$3,default_avatar_key=coalesce($4,default_avatar_key),revision=revision+1,updated_at=now() WHERE account_id=$1").bind(a.id).bind(nickname).bind(v.avatar_asset_id).bind(v.default_avatar_key).execute(&mut *tx).await?;
        audit(&mut tx, a, school, a.id, "miniapp_user.profile", json!({})).await?;
        let value = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT to_jsonb(v) FROM ({VIEW} WHERE u.account_id=$1) v"
        )))
        .bind(a.id)
        .fetch_one(&mut *tx)
        .await?;
        let result = decode(value)?;
        tx.commit().await?;
        Ok(result)
    }
    pub async fn mobile(
        &self,
        a: &Actor,
        id: Uuid,
        v: MobileInput,
        admin: bool,
    ) -> Result<UserView> {
        if admin {
            a.platform()?;
        } else {
            require(!a.is_admin_browser() && a.id == id, "请使用本人小程序身份")?;
            require(v.reason.is_none(), "登记不接受管理字段")?;
        }
        let value = mobile(&v.mobile)?;
        let reason = if admin {
            Some(reason(v.reason.as_deref().unwrap_or(""))?)
        } else {
            None
        };
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        let (school, status, revision) = lock_user(&mut tx, id).await?;
        if !admin && status != "normal" {
            return Err(Error::MiniappBanned);
        }
        if !admin {
            guard_session(&mut tx, a).await?;
        }
        let old: Option<String> =
            sqlx::query_scalar("SELECT mobile FROM miniapp_users WHERE account_id=$1")
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
        if old.as_deref() == Some(value.as_str())
            && (revision == v.revision || (!admin && revision == v.revision + 1))
        {
            tx.commit().await?;
            return self.own(id).await;
        }
        if revision != v.revision || (!admin && old.is_some()) {
            return Err(Error::Conflict);
        }
        sqlx::query("UPDATE miniapp_users SET mobile=$2,mobile_source=$3,mobile_updated_at=now(),revision=revision+1,updated_at=now() WHERE account_id=$1").bind(id).bind(&value).bind(if admin{"admin_corrected"}else{"user_declared"}).execute(&mut *tx).await?;
        audit(
            &mut tx,
            a,
            school,
            id,
            "miniapp_user.mobile",
            json!({"from":masked(old.as_deref()),"to":masked(Some(&value)),"reason":reason}),
        )
        .await?;
        tx.commit().await?;
        self.own(id).await
    }
    pub async fn school(&self, a: &Actor, id: Uuid, v: SchoolInput) -> Result<()> {
        a.platform()?;
        let reason = reason(&v.reason)?;
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        school_binding::lock_accounts(&mut tx, a, id).await?;
        school_binding::platform_session(&mut tx, a).await?;
        let (old, _, revision) = lock_user(&mut tx, id).await?;
        if revision != v.revision {
            return Err(Error::Conflict);
        }
        school_binding::validate_target(&mut tx, id, old, v.school_id).await?;
        if old == Some(v.school_id) {
            tx.commit().await?;
            return Ok(());
        }
        school_binding::change(&mut tx, a, id, old, v.school_id).await?;
        audit(
            &mut tx,
            a,
            old,
            id,
            "miniapp_user.school",
            json!({"from":old,"to":v.school_id,"reason":reason}),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn upload(
        &self,
        a: &Actor,
        bytes: Vec<u8>,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<Uuid> {
        let value = crate::media::south::adapter::postgres::Repository(self.0.clone(), files)
            .upload(a, None, "avatar", bytes, Uuid::new_v4())
            .await?;
        crate::business::uuid(&value, "id")
    }

    pub async fn avatar(
        &self,
        a: &Actor,
        id: Uuid,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<(String, Vec<u8>)> {
        let row=sqlx::query("SELECT x.id FROM miniapp_avatar_assets x JOIN accounts owner ON owner.id=x.owner_id WHERE x.id=$1 AND (x.owner_id=$2 OR ($3 AND EXISTS(SELECT 1 FROM miniapp_users u WHERE u.account_id=owner.id AND u.avatar_asset_id=x.id) AND ($4 OR owner.bound_school_id=ANY($5))))")
  .bind(id).bind(a.id).bind(a.is_admin_browser()).bind(a.platform_admin).bind(a.grants.iter().filter(|g|a.has_permission(g.school_id,"school.user.read")).map(|g|g.school_id).collect::<Vec<_>>()).fetch_optional(&self.0).await?.ok_or(Error::NotFound)?;
        crate::media::south::adapter::postgres::Repository(self.0.clone(), files)
            .read(row.get("id"))
            .await
    }
    pub async fn cleanup(&self) -> Result<()> {
        sqlx::query(
            "DELETE FROM miniapp_phone_binding_requests WHERE created_at<now()-interval '24 hours'",
        )
        .execute(&self.0)
        .await?;
        sqlx::query("DELETE FROM audit_events WHERE action IN ('miniapp_user.phone_verified','miniapp_user.phone_revoked') AND created_at<now()-interval '180 days'")
            .execute(&self.0).await?;
        Ok(())
    }
}
async fn audit(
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

impl crate::miniapp_users::south::port::ManagementStore for Repository {
    async fn list(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        query: &Query,
    ) -> Result<Vec<UserView>> {
        Self::list(self, actor, school, query).await
    }
    async fn detail(&self, actor: &Actor, school: Option<Uuid>, account: Uuid) -> Result<UserView> {
        Self::detail(self, actor, school, account).await
    }
    async fn status(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        account: Uuid,
        input: StatusInput,
    ) -> Result<()> {
        Self::status(self, actor, school, account, input).await
    }
    async fn platform_mobile(
        &self,
        actor: &Actor,
        account: Uuid,
        input: MobileInput,
    ) -> Result<()> {
        self.mobile(actor, account, input, true).await?;
        Ok(())
    }
    async fn school(&self, actor: &Actor, account: Uuid, input: SchoolInput) -> Result<()> {
        Self::school(self, actor, account, input).await
    }
}

impl crate::miniapp_users::south::port::AvatarStore for Repository {
    type Files = crate::media::south::adapter::filesystem::Files;
    async fn upload(&self, actor: &Actor, bytes: Vec<u8>, files: Self::Files) -> Result<Uuid> {
        Self::upload(self, actor, bytes, files).await
    }
    async fn avatar(
        &self,
        actor: &Actor,
        asset: Uuid,
        files: Self::Files,
    ) -> Result<(String, Vec<u8>)> {
        Self::avatar(self, actor, asset, files).await
    }
}
