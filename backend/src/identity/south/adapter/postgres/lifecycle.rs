use super::Repository;
use crate::{
    business::{Actor, Error, Result, hash, secret},
    identity::{
        domain::cancellation::*,
        south::{
            adapter::identity_fingerprint::{Fingerprint, VERSION},
            port::lifecycle::LifecycleStore,
        },
    },
};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use sqlx::{PgConnection, Row};
use uuid::Uuid;

pub async fn lock_identity(connection: &mut PgConnection, app: &str, openid: &str) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,73109))")
        .bind(json!([app, openid]).to_string())
        .execute(connection)
        .await?;
    Ok(())
}

pub async fn lock_account_identity(
    connection: &mut PgConnection,
    account: Uuid,
) -> Result<Vec<(String, String)>> {
    let identities: Vec<(String, String)> = sqlx::query_as(
        "SELECT app_id,openid FROM miniapp_identities WHERE account_id=$1 ORDER BY app_id,openid",
    )
    .bind(account)
    .fetch_all(&mut *connection)
    .await?;
    for (app, openid) in &identities {
        lock_identity(connection, app, openid).await?;
    }
    let current: Vec<(String, String)> = sqlx::query_as(
        "SELECT app_id,openid FROM miniapp_identities WHERE account_id=$1 ORDER BY app_id,openid",
    )
    .bind(account)
    .fetch_all(&mut *connection)
    .await?;
    if current != identities {
        return Err(Error::Conflict);
    }
    Ok(identities)
}

pub async fn registration_allowed(
    connection: &mut PgConnection,
    app: &str,
    openid: &str,
) -> Result<()> {
    let versions: Vec<String> = sqlx::query_scalar("SELECT DISTINCT k.key_version FROM miniapp_registration_block_keys k JOIN miniapp_registration_blocks b ON b.id=k.block_id WHERE linjian_registration_block_status(b.status,b.expires_at,statement_timestamp())='active'").fetch_all(&mut *connection).await?;
    if versions.is_empty() {
        return Ok(());
    }
    let key = Fingerprint::from_env()?;
    if versions.iter().any(|version| version != VERSION) {
        return Err(Error::Configuration("LINJIAN_IDENTITY_FINGERPRINT_KEYS only supports fingerprint version v1, but active registration blocks reference another version; resolve the stored version mismatch without deleting registration blocks".into()));
    }
    let blocked: bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM miniapp_registration_blocks b JOIN miniapp_registration_block_keys k ON k.block_id=b.id WHERE linjian_registration_block_status(b.status,b.expires_at,statement_timestamp())='active' AND k.app_id=$1 AND k.key_version=$2 AND k.fingerprint=$3)").bind(app).bind(VERSION).bind(key.sign(app, openid)).fetch_one(&mut *connection).await?;
    if blocked {
        return Err(Error::Policy("registration_blocked"));
    }
    Ok(())
}

pub async fn ensure_block(
    connection: &mut PgConnection,
    account: Uuid,
    actor: Option<Uuid>,
    reason: &str,
    origin: &str,
) -> Result<Uuid> {
    store_block(connection, account, actor, reason, origin, None).await
}

pub async fn ensure_timed_block(
    connection: &mut PgConnection,
    account: Uuid,
    actor: Option<Uuid>,
    reason: &str,
    ban_id: Uuid,
    expiry: DateTime<Utc>,
) -> Result<Uuid> {
    store_block(
        connection,
        account,
        actor,
        reason,
        "timed_account_ban",
        Some((ban_id, expiry)),
    )
    .await
}

async fn store_block(
    connection: &mut PgConnection,
    account: Uuid,
    actor: Option<Uuid>,
    reason: &str,
    origin: &str,
    timed_ban: Option<(Uuid, DateTime<Utc>)>,
) -> Result<Uuid> {
    let identities: Vec<(String, String)> = sqlx::query_as(
        "SELECT app_id,openid FROM miniapp_identities WHERE account_id=$1 ORDER BY app_id,openid",
    )
    .bind(account)
    .fetch_all(&mut *connection)
    .await?;
    if identities.is_empty() {
        return Err(Error::Policy("identity_evidence_missing"));
    }
    let key = Fingerprint::from_env()?;
    let existing: Option<Uuid> = if timed_ban.is_some() {
        None
    } else {
        sqlx::query_scalar("SELECT id FROM miniapp_registration_blocks WHERE source_account_id=$1 AND status='active' AND origin=$2 LIMIT 1")
            .bind(account).bind(origin).fetch_optional(&mut *connection).await?
    };
    let id = existing.unwrap_or_else(Uuid::now_v7);
    if existing.is_none() {
        sqlx::query("INSERT INTO miniapp_registration_blocks(id,source_account_id,origin,reason,created_by,ban_id,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)")
            .bind(id).bind(account).bind(origin).bind(reason).bind(actor)
            .bind(timed_ban.map(|(ban_id, _)| ban_id)).bind(timed_ban.map(|(_, expiry)| expiry))
            .execute(&mut *connection).await?;
        sqlx::query("INSERT INTO audit_events(id,actor_id,action,object_id,detail) VALUES($1,$2,'registration_block.create',$3,jsonb_build_object('origin',$4::text))").bind(Uuid::now_v7()).bind(actor).bind(id).bind(origin).execute(&mut *connection).await?;
    }
    for (app, openid) in identities {
        sqlx::query("INSERT INTO miniapp_registration_block_keys(block_id,app_id,key_version,fingerprint) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING").bind(id).bind(&app).bind(VERSION).bind(key.sign(&app, &openid)).execute(&mut *connection).await?;
    }
    Ok(id)
}

pub async fn update_timed_block(
    connection: &mut PgConnection,
    ban_id: Uuid,
    actor: Uuid,
    reason: &str,
    expiry: Option<DateTime<Utc>>,
) -> Result<()> {
    let count = if let Some(expiry) = expiry {
        sqlx::query("UPDATE miniapp_registration_blocks SET expires_at=$2,revision=revision+1 WHERE ban_id=$1 AND status='active'")
            .bind(ban_id).bind(expiry).execute(connection).await?
    } else {
        sqlx::query("UPDATE miniapp_registration_blocks SET status='revoked',revoked_at=statement_timestamp(),revoked_by=$2,revoke_reason=$3,revision=revision+1 WHERE ban_id=$1 AND status='active'")
            .bind(ban_id).bind(actor).bind(reason).execute(connection).await?
    };
    if count.rows_affected() != 1 {
        return Err(Error::Conflict);
    }
    Ok(())
}

pub async fn revoke_credentials(connection: &mut PgConnection, account: Uuid) -> Result<()> {
    Repository::revoke_account_in(connection, account, "account_cancelled").await?;
    sqlx::query("DELETE FROM sessions WHERE account_id=$1 AND kind='miniapp'")
        .bind(account)
        .execute(&mut *connection)
        .await?;
    sqlx::query("UPDATE miniapp_refresh_tokens SET result=NULL,result_expires_at=NULL WHERE family_id IN (SELECT id FROM miniapp_session_families WHERE account_id=$1)").bind(account).execute(&mut *connection).await?;
    sqlx::query("UPDATE miniapp_onboarding_attempts SET cancelled=true,result=NULL WHERE account_id=$1 OR (app_id,openid) IN (SELECT app_id,openid FROM miniapp_identities WHERE account_id=$1)").bind(account).execute(&mut *connection).await?;
    Ok(())
}

// Call after identity locks and before challenge locks. Account locking serializes
// cancellation with logout, refresh and account moderation; recheck the stored
// session rather than trusting the Actor extracted before this transaction.
async fn cancellation_session(connection: &mut PgConnection, actor: &Actor) -> Result<()> {
    require_miniapp(actor)?;
    let active: bool = sqlx::query_scalar(
        "SELECT active AND lifecycle_state='active' FROM accounts WHERE id=$1 FOR UPDATE",
    )
    .bind(actor.id)
    .fetch_optional(&mut *connection)
    .await?
    .ok_or(Error::Unauthorized)?;
    if !active {
        return Err(Error::Unauthorized);
    }
    let status: String =
        sqlx::query_scalar("SELECT linjian_miniapp_status(status,ban_expires_at,statement_timestamp()) FROM miniapp_users WHERE account_id=$1 FOR UPDATE")
            .bind(actor.id)
            .fetch_optional(&mut *connection)
            .await?
            .ok_or(Error::Unauthorized)?;
    if status != "normal" {
        return Err(Error::MiniappBanned);
    }
    sqlx::query("SELECT se.token_hash FROM sessions se JOIN miniapp_session_families f ON f.id=se.family_id WHERE se.account_id=$1 AND se.token_hash=$2 AND se.kind='miniapp' AND linjian_session_valid(se) FOR SHARE OF f,se")
        .bind(actor.id).bind(&actor.session_hash).fetch_optional(&mut *connection).await?.ok_or(Error::Unauthorized)?;
    Ok(())
}

async fn receipt_in(connection: &mut PgConnection, account: Uuid) -> Result<Value> {
    sqlx::query_scalar("SELECT jsonb_build_object('id',r.id,'state',a.lifecycle_state,'phase',r.phase,'created_at',r.created_at,'completed_at',r.completed_at) FROM account_cancellation_requests r JOIN accounts a ON a.id=r.account_id WHERE r.account_id=$1").bind(account).fetch_optional(connection).await?.ok_or(Error::NotFound)
}

impl Repository {
    pub async fn privacy_projection(&self, value: Value) -> Result<Value> {
        Ok(self.privacy_projection_checked(value).await?.0)
    }

    pub async fn privacy_projection_checked(&self, value: Value) -> Result<(Value, bool)> {
        Ok(sqlx::query_as("WITH projected AS MATERIALIZED (SELECT linjian_privacy_projection($1) AS document) SELECT document, document IS DISTINCT FROM $1 FROM projected")
            .bind(value)
            .fetch_one(&self.0)
            .await?)
    }

    pub async fn cleanup_cancelled_account(&self) -> Result<bool> {
        let candidate:Option<(Uuid,Uuid)>=sqlx::query_as("SELECT r.id,r.account_id FROM account_cancellation_requests r JOIN account_cancellation_jobs j ON j.request_id=r.id WHERE j.completed_at IS NULL AND j.next_retry_at<=now() ORDER BY r.created_at LIMIT 1").fetch_optional(&self.0).await?;
        let Some((request, account)) = candidate else {
            return Ok(false);
        };
        let result = self.cleanup_cancelled_account_in(request, account).await;
        if result.is_err() {
            sqlx::query("UPDATE account_cancellation_jobs SET attempts=attempts+1,last_error_code='cleanup_retry',next_retry_at=now()+make_interval(secs=>least(3600,5*power(2,least(attempts,10)))+random()*5) WHERE request_id=$1 AND completed_at IS NULL").bind(request).execute(&self.0).await?;
        }
        result.map(|()| true)
    }

    async fn cleanup_cancelled_account_in(&self, request: Uuid, account: Uuid) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        lock_account_identity(&mut tx, account).await?;
        sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        let pending:bool=sqlx::query_scalar("SELECT completed_at IS NULL FROM account_cancellation_jobs WHERE request_id=$1 FOR UPDATE").bind(request).fetch_one(&mut *tx).await?;
        if !pending {
            return Ok(());
        }
        let status: String =
            sqlx::query_scalar("SELECT CASE WHEN ban_id IS NULL THEN status ELSE 'normal' END FROM miniapp_users WHERE account_id=$1 FOR UPDATE")
                .bind(account)
                .fetch_one(&mut *tx)
                .await?;
        if status == "banned" {
            ensure_block(&mut tx, account, None, "封禁账号注销", "account_ban").await?;
        }
        for query in [
            "DELETE FROM miniapp_phone_binding_requests WHERE ctid IN (SELECT ctid FROM miniapp_phone_binding_requests WHERE account_id=$1 LIMIT 500)",
            "DELETE FROM miniapp_phone_bindings WHERE account_id=$1",
            "DELETE FROM notifications WHERE ctid IN (SELECT ctid FROM notifications WHERE account_id=$1 LIMIT 500)",
            "DELETE FROM follows WHERE ctid IN (SELECT ctid FROM follows WHERE follower_id=$1 OR target_id=$1 LIMIT 500)",
            "DELETE FROM post_content_preferences WHERE ctid IN (SELECT ctid FROM post_content_preferences WHERE account_id=$1 LIMIT 500)",
            "DELETE FROM comment_content_preferences WHERE ctid IN (SELECT ctid FROM comment_content_preferences WHERE account_id=$1 LIMIT 500)",
            "DELETE FROM post_reactions WHERE ctid IN (SELECT ctid FROM post_reactions WHERE account_id=$1 LIMIT 500)",
            "DELETE FROM comment_reactions WHERE ctid IN (SELECT ctid FROM comment_reactions WHERE account_id=$1 LIMIT 500)",
            "DELETE FROM miniapp_legal_acceptances WHERE account_id=$1",
            "DELETE FROM miniapp_onboarding_attempts WHERE account_id=$1 OR (app_id,openid) IN (SELECT app_id,openid FROM miniapp_identities WHERE account_id=$1)",
            "UPDATE miniapp_school_change_requests SET status='invalidated',closed_at=now(),result_reason_code='account_cancelled',revision=revision+1 WHERE account_id=$1 AND status='pending'",
            "UPDATE miniapp_school_change_requests SET declared_student_name=NULL,declared_student_number=NULL,reason=NULL,result_reason=NULL,personal_data_purged_at=now() WHERE account_id=$1",
            "UPDATE miniapp_school_change_documents SET purge_after=now(),retry_at=now() WHERE owner_id=$1 AND state IN ('ready','uploading')",
            "DELETE FROM file_asset_references WHERE asset_id IN (SELECT id FROM file_assets WHERE owner_id=$1 AND purpose='avatar')",
            "UPDATE file_assets SET gc_after=now(),expires_at=now() WHERE owner_id=$1 AND purpose='avatar' AND state IN ('ready','uploading')",
        ] {
            sqlx::query(query).bind(account).execute(&mut *tx).await?;
        }
        let remaining:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM post_content_preferences WHERE account_id=$1) OR EXISTS(SELECT 1 FROM comment_content_preferences WHERE account_id=$1) OR EXISTS(SELECT 1 FROM miniapp_phone_binding_requests WHERE account_id=$1) OR EXISTS(SELECT 1 FROM notifications WHERE account_id=$1) OR EXISTS(SELECT 1 FROM follows WHERE follower_id=$1 OR target_id=$1) OR EXISTS(SELECT 1 FROM post_reactions WHERE account_id=$1) OR EXISTS(SELECT 1 FROM comment_reactions WHERE account_id=$1)").bind(account).fetch_one(&mut *tx).await?;
        if remaining {
            tx.commit().await?;
            return Ok(());
        }
        let review:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM posts WHERE author_id=$1) OR EXISTS(SELECT 1 FROM comments WHERE author_id=$1) OR EXISTS(SELECT 1 FROM audit_events WHERE actor_id=$1 AND action<>'account.cancellation') OR EXISTS(SELECT 1 FROM cases WHERE account_id=$1) OR EXISTS(SELECT 1 FROM file_assets WHERE owner_id=$1) OR EXISTS(SELECT 1 FROM miniapp_school_change_documents WHERE owner_id=$1)").bind(account).fetch_one(&mut *tx).await?;
        sqlx::query("UPDATE accounts SET lifecycle_state='cancelled',cancelled_at=now(),bound_school_id=NULL,username='linjian-cancelled-'||id::text,avatar_url='' WHERE id=$1").bind(account).execute(&mut *tx).await?;
        sqlx::query("DELETE FROM miniapp_identities WHERE account_id=$1")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE account_cancellation_requests SET phase=$2,completed_at=CASE WHEN $2='completed' THEN now() ELSE NULL END WHERE id=$1",
        )
        .bind(request)
        .bind(if review { "manual_review" } else { "completed" })
        .execute(&mut *tx)
        .await?;
        sqlx::query("UPDATE account_cancellation_jobs SET completed_at=now(),last_error_code=NULL WHERE request_id=$1").bind(request).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn cleanup_cancellation_receipts(&self) -> Result<()> {
        sqlx::query("DELETE FROM account_cancellation_challenges WHERE receipt_expires_at<now()")
            .execute(&self.0)
            .await?;
        Ok(())
    }
}

impl LifecycleStore for Repository {
    async fn cleanup_requests(&self, actor: &Actor, query: &GovernanceQuery) -> Result<Vec<Value>> {
        let mut tx = self.0.begin().await?;
        crate::miniapp_users::south::adapter::postgres::school_binding::platform_session(
            &mut tx, actor,
        )
        .await?;
        let rows = sqlx::query_scalar(
            "SELECT jsonb_build_object(
            'id',r.id,'state',a.lifecycle_state,'phase',r.phase,'created_at',r.created_at,
            'completed_at',r.completed_at,'attempts',j.attempts,'next_retry_at',j.next_retry_at,
            'last_error_code',j.last_error_code,'subject',jsonb_build_object(
                'account_id',a.id,'lifecycle',a.lifecycle_state,
                'nickname',NULL::text,'school_name',NULL::text,'account_status',NULL::text),
            'post_count',(SELECT count(*) FROM posts p WHERE p.author_id=r.account_id),
            'comment_count',(SELECT count(*) FROM comments c WHERE c.author_id=r.account_id),
            'source_events',(SELECT coalesce(jsonb_agg(v.id),'[]'::jsonb) FROM (
                SELECT o.id FROM forum_outbox o JOIN posts p ON p.id=o.post_id
                WHERE p.author_id=r.account_id ORDER BY o.created_at LIMIT 100) v))
            FROM account_cancellation_requests r JOIN accounts a ON a.id=r.account_id
            JOIN account_cancellation_jobs j ON j.request_id=r.id
            WHERE ($1::uuid IS NULL OR r.id=$1) AND ($2::uuid IS NULL OR r.account_id=$2)
              AND ($3::text IS NULL OR r.phase=$3)
            ORDER BY r.created_at DESC,r.id DESC LIMIT 30 OFFSET $4",
        )
        .bind(query.record_id)
        .bind(query.account_id)
        .bind(query.phase.as_deref())
        .bind((query.page - 1) * 30)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows)
    }
    async fn challenge(&self, actor: &Actor, app: &str, openid: &str) -> Result<Value> {
        let mut tx = self.0.begin().await?;
        lock_identity(&mut tx, app, openid).await?;
        let account: Uuid = sqlx::query_scalar(
            "SELECT account_id FROM miniapp_identities WHERE app_id=$1 AND openid=$2",
        )
        .bind(app)
        .bind(openid)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::Forbidden)?;
        if account != actor.id {
            return Err(Error::Forbidden);
        }
        cancellation_session(&mut tx, actor).await?;
        let valid: bool=sqlx::query_scalar("SELECT account_kind='ordinary' AND NOT platform_admin AND password_hash IS NULL AND NOT EXISTS(SELECT 1 FROM school_memberships m WHERE m.account_id=a.id AND m.role IN ('admin','operator')) FROM accounts a WHERE id=$1 FOR UPDATE").bind(account).fetch_one(&mut *tx).await?;
        if !valid {
            return Err(Error::Policy("cancellation_manual_required"));
        }
        let count: i64=sqlx::query_scalar("SELECT count(*) FROM account_cancellation_challenges WHERE account_id=$1 AND created_at>now()-interval '10 minutes'").bind(account).fetch_one(&mut *tx).await?;
        if count >= 10 {
            return Err(Error::RateLimited);
        }
        let token = secret();
        sqlx::query(
            "INSERT INTO account_cancellation_challenges(token_hash,account_id) VALUES($1,$2)",
        )
        .bind(hash(&token))
        .bind(account)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(json!({"challenge":token,"notice_version":NOTICE_VERSION,"expires_in":300}))
    }

    async fn cancel(&self, actor: &Actor, input: &CancelInput) -> Result<Value> {
        let mut tx = self.0.begin().await?;
        let account: Uuid=sqlx::query_scalar("SELECT account_id FROM account_cancellation_challenges WHERE token_hash=$1 AND receipt_expires_at>now()").bind(hash(&input.challenge)).fetch_optional(&mut *tx).await?.ok_or(Error::Unauthorized)?;
        if account != actor.id {
            return Err(Error::Forbidden);
        }
        lock_account_identity(&mut tx, account).await?;
        cancellation_session(&mut tx, actor).await?;
        let row=sqlx::query("SELECT lifecycle_state,account_kind,password_hash,platform_admin FROM accounts WHERE id=$1 FOR UPDATE").bind(account).fetch_one(&mut *tx).await?;
        let challenge=sqlx::query("SELECT consumed_at IS NOT NULL AS consumed,expires_at>now() AS valid FROM account_cancellation_challenges WHERE token_hash=$1 FOR UPDATE").bind(hash(&input.challenge)).fetch_one(&mut *tx).await?;
        if row.get::<String, _>("lifecycle_state") != "active" {
            let key: Uuid = sqlx::query_scalar(
                "SELECT request_key FROM account_cancellation_requests WHERE account_id=$1",
            )
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
            if key != input.request_key {
                return Err(Error::Conflict);
            }
            return receipt_in(&mut tx, account).await;
        }
        if challenge.get::<bool, _>("consumed") || !challenge.get::<bool, _>("valid") {
            return Err(Error::Unauthorized);
        }
        if row.get::<String, _>("account_kind") != "ordinary"
            || row.get::<bool, _>("platform_admin")
            || row.get::<Option<String>, _>("password_hash").is_some()
        {
            return Err(Error::Policy("cancellation_manual_required"));
        }
        let role: bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM school_memberships WHERE account_id=$1 AND role IN ('admin','operator'))").bind(account).fetch_one(&mut *tx).await?;
        if role {
            return Err(Error::Policy("cancellation_manual_required"));
        }
        let status: String =
            sqlx::query_scalar("SELECT CASE WHEN ban_id IS NULL THEN status ELSE 'normal' END FROM miniapp_users WHERE account_id=$1 FOR UPDATE")
                .bind(account)
                .fetch_one(&mut *tx)
                .await?;
        if status == "banned" {
            ensure_block(&mut tx, account, None, "封禁账号注销", "account_ban").await?;
        }
        sqlx::query("UPDATE accounts SET lifecycle_state='closing',closing_at=now(),username='linjian-cancelled-'||id::text,active=false,password_hash=NULL,wx_openid=NULL,display_name='账号已注销',avatar_url='' WHERE id=$1").bind(account).execute(&mut *tx).await?;
        revoke_credentials(&mut tx, account).await?;
        sqlx::query("DELETE FROM sessions WHERE account_id=$1")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE school_memberships SET role='revoked' WHERE account_id=$1")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE miniapp_users SET nickname='账号已注销',avatar_asset_id=NULL,mobile=NULL,mobile_source=NULL,mobile_updated_at=NULL,revision=revision+1,updated_at=now() WHERE account_id=$1").bind(account).execute(&mut *tx).await?;
        let id = Uuid::now_v7();
        sqlx::query("INSERT INTO account_cancellation_requests(id,account_id,request_key,notice_version) VALUES($1,$2,$3,$4)").bind(id).bind(account).bind(input.request_key).bind(&input.notice_version).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO account_cancellation_jobs(request_id) VALUES($1)")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE account_cancellation_challenges SET consumed_at=now() WHERE token_hash=$1",
        )
        .bind(hash(&input.challenge))
        .execute(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO audit_events(id,actor_id,action,object_id) VALUES($1,$2,'account.cancellation',$3)").bind(Uuid::now_v7()).bind(account).bind(id).execute(&mut *tx).await?;
        let result = receipt_in(&mut tx, account).await?;
        tx.commit().await?;
        Ok(result)
    }

    async fn receipt(&self, token: &str) -> Result<Value> {
        let mut connection = self.0.acquire().await?;
        let account: Uuid=sqlx::query_scalar("SELECT account_id FROM account_cancellation_challenges WHERE token_hash=$1 AND receipt_expires_at>now()").bind(hash(token)).fetch_optional(&mut *connection).await?.ok_or(Error::Unauthorized)?;
        receipt_in(&mut connection, account).await
    }

    async fn blocks(&self, actor: &Actor, query: &GovernanceQuery) -> Result<Vec<Value>> {
        let mut tx = self.0.begin().await?;
        crate::miniapp_users::south::adapter::postgres::school_binding::platform_session(
            &mut tx, actor,
        )
        .await?;
        let rows = sqlx::query_scalar("SELECT jsonb_build_object(
            'id',b.id,'origin',b.origin,'status',linjian_registration_block_status(b.status,b.expires_at,statement_timestamp()),'expires_at',b.expires_at,'reason',b.reason,
            'created_at',b.created_at,'revoked_at',b.revoked_at,'revision',b.revision,
            'subject',jsonb_build_object(
                'account_id',a.id,'lifecycle',COALESCE(a.lifecycle_state,'unresolved'),
                'nickname',CASE WHEN a.lifecycle_state='active' THEN u.nickname END,
                'school_name',CASE WHEN a.lifecycle_state='active' THEN s.name END,
                'account_status',CASE WHEN a.lifecycle_state='active' THEN linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp()) END))
            FROM miniapp_registration_blocks b
            LEFT JOIN miniapp_users u ON u.account_id=b.source_account_id
            LEFT JOIN accounts a ON a.id=u.account_id AND a.account_kind='ordinary'
            LEFT JOIN schools s ON s.id=a.bound_school_id AND a.lifecycle_state='active'
            WHERE ($1::uuid IS NULL OR b.id=$1) AND ($2::uuid IS NULL OR a.id=$2)
              AND ($3::text IS NULL OR (a.lifecycle_state='active' AND strpos(lower(u.nickname),lower($3)) > 0))
              AND ($4::text IS NULL OR linjian_registration_block_status(b.status,b.expires_at,statement_timestamp())=$4)
            ORDER BY b.created_at DESC,b.id DESC LIMIT 30 OFFSET $5")
            .bind(query.record_id)
            .bind(query.account_id)
            .bind(query.nickname.as_deref().map(str::trim))
            .bind(query.status.as_deref())
            .bind((query.page - 1) * 30)
            .fetch_all(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(rows)
    }

    async fn create_block(&self, actor: &Actor, input: &BlockInput) -> Result<Value> {
        let mut tx = self.0.begin().await?;
        let identities = lock_account_identity(&mut tx, input.account_id).await?;
        crate::miniapp_users::south::adapter::postgres::school_binding::platform_session(
            &mut tx, actor,
        )
        .await?;
        let state: String=sqlx::query_scalar("SELECT lifecycle_state FROM accounts WHERE id=$1 AND account_kind='ordinary' AND NOT platform_admin AND password_hash IS NULL FOR UPDATE").bind(input.account_id).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        if identities.is_empty() || state != "active" {
            return Err(Error::Policy("identity_evidence_missing"));
        }
        let active_timed_ban: Option<(Uuid, DateTime<Utc>, Option<Uuid>)> = sqlx::query_as(
            "SELECT u.ban_id,u.ban_expires_at,a.bound_school_id FROM miniapp_users u JOIN accounts a ON a.id=u.account_id
            WHERE u.account_id=$1 AND u.ban_expires_at>statement_timestamp() FOR UPDATE OF u",
        )
        .bind(input.account_id)
        .fetch_optional(&mut *tx)
        .await?;
        let id = ensure_block(
            &mut tx,
            input.account_id,
            Some(actor.id),
            input.reason.trim(),
            "platform",
        )
        .await?;
        sqlx::query("UPDATE miniapp_users SET status='banned',ban_id=NULL,ban_expires_at=NULL,status_reason=$2,status_changed_at=now(),status_changed_by=$3,revision=revision+1 WHERE account_id=$1").bind(input.account_id).bind(input.reason.trim()).bind(actor.id).execute(&mut *tx).await?;
        if let Some((ban_id, expiry, school)) = active_timed_ban {
            sqlx::query("INSERT INTO audit_events(id,school_id,actor_id,action,object_id,detail) VALUES($1,$2,$3,'miniapp_user.status',$4,$5)")
                .bind(Uuid::now_v7()).bind(school).bind(actor.id).bind(input.account_id)
                .bind(json!({"operation":"ban","from":"banned","to":"banned","reason":input.reason.trim(),"ban_id":ban_id,"previous_ban_expires_at":expiry}))
                .execute(&mut *tx).await?;
        }
        revoke_credentials(&mut tx, input.account_id).await?;
        let block=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'origin',origin,'status',status,'reason',reason,'created_at',created_at,'revoked_at',revoked_at,'revision',revision) FROM miniapp_registration_blocks WHERE id=$1").bind(id).fetch_one(&mut *tx).await?;
        tx.commit().await?;
        Ok(block)
    }

    async fn revoke_block(&self, actor: &Actor, id: Uuid, input: &RevokeInput) -> Result<()> {
        let mut tx = self.0.begin().await?;
        crate::miniapp_users::south::adapter::postgres::school_binding::platform_session(
            &mut tx, actor,
        )
        .await?;
        let source = sqlx::query_scalar::<_, Uuid>(
            "SELECT a.id FROM accounts a
            JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=$1 AND a.account_kind='ordinary'
            FOR KEY SHARE OF a,u",
        )
        .bind(input.expected_source_account_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::Conflict)?;
        let count = sqlx::query(
            "UPDATE miniapp_registration_blocks SET status='revoked',revoked_at=now(),
            revoked_by=$2,revoke_reason=$3,revision=revision+1
            WHERE id=$1 AND origin<>'timed_account_ban' AND status='active' AND revision=$4 AND source_account_id=$5",
        )
        .bind(id)
        .bind(actor.id)
        .bind(input.reason.trim())
        .bind(input.revision)
        .bind(source)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if count != 1 {
            return Err(Error::Conflict);
        }
        sqlx::query("INSERT INTO audit_events(id,actor_id,action,object_id,detail)
            VALUES($1,$2,'registration_block.revoke',$3,jsonb_build_object('expected_source_account_id',$4::uuid,'evidence_ref',$5::text))")
            .bind(Uuid::now_v7()).bind(actor.id).bind(id).bind(source).bind(input.evidence_ref.trim())
            .execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
}
