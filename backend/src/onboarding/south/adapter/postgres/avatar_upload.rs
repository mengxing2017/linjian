//! Avatar preparation authorized by a verified, confirmed onboarding capability.
//! No session or synthetic Actor is created for this restricted operation.
use super::Repository;
use crate::{
    business::{Error, Result, hash, require},
    media::south::adapter::{
        filesystem::{Files, digest},
        lifecycle::{self, FileLock},
    },
};
use serde_json::{Value, json};
use sqlx::{Connection, Postgres, Row, Transaction};
use uuid::Uuid;

const DAILY_DECODE_LIMIT: i64 = 10;

enum Reservation {
    Ready(Uuid),
    Prepare { account: Uuid, lease: Uuid },
}

/// Lock identity, account/profile, then attempt, matching onboarding completion.
async fn authorize(tx: &mut Transaction<'_, Postgres>, ticket_hash: &str) -> Result<Uuid> {
    let identity = sqlx::query("SELECT app_id,openid FROM miniapp_onboarding_attempts WHERE token_hash=$1 AND NOT cancelled AND NOT completed AND expires_at>now()")
        .bind(ticket_hash).fetch_optional(&mut **tx).await?.ok_or(Error::Unauthorized)?;
    let app: String = identity.get("app_id");
    let openid: String = identity.get("openid");
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,73109))")
        .bind(json!([app, openid]).to_string())
        .execute(&mut **tx)
        .await?;
    let account: Uuid = sqlx::query_scalar(
        "SELECT account_id FROM miniapp_identities WHERE app_id=$1 AND openid=$2",
    )
    .bind(&app)
    .bind(&openid)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(Error::Unauthorized)?;
    let (_, status, _) =
        crate::miniapp_users::south::adapter::postgres::lock_user(tx, account).await?;
    if status != "normal" {
        return Err(Error::MiniappBanned);
    }
    let permitted: bool = sqlx::query_scalar("SELECT active AND account_kind='ordinary' AND lifecycle_state='active' AND NOT EXISTS(SELECT 1 FROM miniapp_onboarding WHERE account_id=$1 AND completed_at IS NOT NULL) FROM accounts WHERE id=$1")
        .bind(account).fetch_one(&mut **tx).await?;
    if !permitted {
        return Err(Error::Forbidden);
    }
    sqlx::query("SELECT token_hash FROM miniapp_onboarding_attempts WHERE token_hash=$1 AND account_id=$2 AND NOT cancelled AND NOT completed AND expires_at>now() FOR UPDATE")
        .bind(ticket_hash).bind(account).fetch_optional(&mut **tx).await?.ok_or(Error::Unauthorized)?;
    // Share the catalog lock with confirm/complete, so publication cannot race a
    // policy change between its consent check and commit.
    sqlx::query("SELECT id FROM legal_document_catalog FOR SHARE")
        .execute(&mut **tx)
        .await?;
    let covered: bool = sqlx::query_scalar("SELECT NOT EXISTS(SELECT 1 FROM legal_documents d WHERE d.content IS NOT NULL AND NOT EXISTS(SELECT 1 FROM miniapp_legal_acceptances a WHERE a.account_id=$1 AND a.kind=d.kind AND a.revision=d.revision))")
        .bind(account).fetch_one(&mut **tx).await?;
    require(covered, "请重新阅读并确认当前版本的协议")?;
    Ok(account)
}

impl Repository {
    pub async fn upload_avatar(
        &self,
        ticket: &str,
        bytes: Vec<u8>,
        key: Uuid,
        files: Files,
    ) -> Result<Value> {
        require(
            ticket.len() == 64 && ticket.bytes().all(|byte| byte.is_ascii_hexdigit()),
            "入驻凭据不合法",
        )?;
        require(
            !bytes.is_empty()
                && bytes.len() <= files.config.upload.max_image_bytes
                && bytes.len() <= crate::media::domain::static_image::MAX_UPLOAD_BYTES,
            "图片不能超过 5 MiB",
        )?;
        let ticket_hash = hash(ticket);
        let input_hash = digest(&bytes);
        let reservation = self
            .reserve_avatar(&ticket_hash, &input_hash, key, &files)
            .await?;
        let (account, lease) = match reservation {
            Reservation::Ready(id) => {
                return crate::media::south::adapter::postgres::Repository(self.0.clone(), files)
                    .view(id)
                    .await;
            }
            Reservation::Prepare { account, lease } => (account, lease),
        };
        let result = self
            .prepare_avatar(&ticket_hash, account, lease, key, bytes, files)
            .await;
        if result.is_err() {
            // Do not undo the quota reservation. Even invalid images and failed
            // attempts consumed decoding resources, and retries remain bounded.
            let _ = sqlx::query("UPDATE miniapp_onboarding_avatar_uploads SET lease_token=NULL,lease_expires_at=NULL WHERE account_id=$1 AND request_key=$2 AND lease_token=$3")
                .bind(account).bind(key).bind(lease).execute(&self.0).await;
        }
        result
    }

    async fn reserve_avatar(
        &self,
        ticket_hash: &str,
        input_hash: &str,
        key: Uuid,
        files: &Files,
    ) -> Result<Reservation> {
        let mut tx = lifecycle::begin(&self.0).await?;
        let account = authorize(&mut tx, ticket_hash).await?;
        let existing = sqlx::query("SELECT attempt_hash,input_sha256,asset_id,lease_expires_at>now() AS leased FROM miniapp_onboarding_avatar_uploads WHERE account_id=$1 AND request_key=$2 FOR UPDATE")
            .bind(account).bind(key).fetch_optional(&mut *tx).await?;
        if let Some(row) = existing {
            if row.get::<String, _>("attempt_hash") != ticket_hash
                || row.get::<String, _>("input_sha256") != input_hash
            {
                return Err(Error::Conflict);
            }
            if let Some(id) = row.get::<Option<Uuid>, _>("asset_id") {
                let ready: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM file_assets f JOIN miniapp_avatar_assets a ON a.id=f.id WHERE f.id=$1 AND f.owner_id=$2 AND f.purpose='avatar' AND f.store_id=$3 AND f.state='ready' AND NOT f.ever_bound AND f.expires_at>now())")
                    .bind(id).bind(account).bind(files.store_id).fetch_one(&mut *tx).await?;
                if ready {
                    tx.commit().await?;
                    return Ok(Reservation::Ready(id));
                }
            }
            if row.get::<Option<bool>, _>("leased").unwrap_or(false) {
                return Err(Error::Conflict);
            }
        }
        let count: i64 = sqlx::query_scalar("SELECT coalesce(sum(decode_attempts),0)::bigint FROM miniapp_onboarding_avatar_uploads WHERE account_id=$1 AND created_at>now()-interval '24 hours'")
            .bind(account).fetch_one(&mut *tx).await?;
        if count >= DAILY_DECODE_LIMIT {
            return Err(Error::RateLimited);
        }
        let lease = Uuid::new_v4();
        sqlx::query("INSERT INTO miniapp_onboarding_avatar_uploads(account_id,attempt_hash,request_key,input_sha256,decode_attempts,lease_token,lease_expires_at) VALUES($1,$2,$3,$4,1,$5,now()+interval '2 minutes') ON CONFLICT(account_id,request_key) DO UPDATE SET decode_attempts=miniapp_onboarding_avatar_uploads.decode_attempts+1,lease_token=excluded.lease_token,lease_expires_at=excluded.lease_expires_at")
            .bind(account).bind(ticket_hash).bind(key).bind(input_hash).bind(lease).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(Reservation::Prepare { account, lease })
    }

    async fn prepare_avatar(
        &self,
        ticket_hash: &str,
        account: Uuid,
        lease: Uuid,
        key: Uuid,
        bytes: Vec<u8>,
        files: Files,
    ) -> Result<Value> {
        let input_hash = digest(&bytes);
        let (mime, width, height, bytes) = files.prepare_image(bytes, "avatar").await?;
        let output_hash = digest(&bytes);
        let id = Uuid::now_v7();
        // Keep GC/backup coordination over both durable staging and filesystem
        // I/O. No account or attempt transaction stays open during file I/O.
        let mut file_lock = FileLock::shared(&self.0).await?;
        let mut tx = file_lock.connection.begin().await?;
        lifecycle::configure(&mut tx, files.config.lifecycle.orphan_grace_hours).await?;
        require(
            authorize(&mut tx, ticket_hash).await? == account,
            "入驻身份已变化",
        )?;
        let owned: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM miniapp_onboarding_avatar_uploads WHERE account_id=$1 AND request_key=$2 AND lease_token=$3 AND lease_expires_at>now())")
            .bind(account).bind(key).bind(lease).fetch_one(&mut *tx).await?;
        if !owned {
            return Err(Error::Conflict);
        }
        let hours = files.config.lifecycle.unbound_ttl_hours;
        sqlx::query("INSERT INTO file_assets(id,school_id,owner_id,purpose,store_id,mime_type,size_bytes,width,height,sha256,state,idempotency_key,expires_at,gc_after,upload_sha256) VALUES($1,NULL,$2,'avatar',$3,$4,$5,$6,$7,$8,'uploading',$1,now()+make_interval(hours=>$9),now()+make_interval(hours=>$9),$10)")
            .bind(id).bind(account).bind(files.store_id).bind(&mime).bind(bytes.len() as i64)
            .bind(width as i32).bind(height as i32).bind(&output_hash).bind(hours as i32).bind(input_hash)
            .execute(&mut *tx).await?;
        sqlx::query("UPDATE miniapp_onboarding_avatar_uploads SET asset_id=$3,lease_expires_at=now()+interval '2 minutes' WHERE account_id=$1 AND request_key=$2 AND lease_token=$4")
            .bind(account).bind(key).bind(id).bind(lease).execute(&mut *tx).await?;
        tx.commit().await?;
        files.write(id, bytes).await?;

        let mut tx = file_lock.connection.begin().await?;
        lifecycle::configure(&mut tx, files.config.lifecycle.orphan_grace_hours).await?;
        require(
            authorize(&mut tx, ticket_hash).await? == account,
            "入驻身份已变化",
        )?;
        let owned: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM miniapp_onboarding_avatar_uploads WHERE account_id=$1 AND request_key=$2 AND lease_token=$3 AND asset_id=$4 AND lease_expires_at>now())")
            .bind(account).bind(key).bind(lease).bind(id).fetch_one(&mut *tx).await?;
        if !owned {
            return Err(Error::Conflict);
        }
        let ready = sqlx::query("UPDATE file_assets SET state='ready' WHERE id=$1 AND state='uploading' AND owner_id=$2 AND expires_at>now()")
            .bind(id).bind(account).execute(&mut *tx).await?.rows_affected();
        if ready != 1 {
            return Err(Error::Conflict);
        }
        sqlx::query("INSERT INTO miniapp_avatar_assets(id,owner_id,mime_type) VALUES($1,$2,$3)")
            .bind(id)
            .bind(account)
            .bind(mime)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE miniapp_onboarding_avatar_uploads SET lease_token=NULL,lease_expires_at=NULL WHERE account_id=$1 AND request_key=$2 AND lease_token=$3")
            .bind(account).bind(key).bind(lease).execute(&mut *tx).await?;
        tx.commit().await?;
        file_lock.release().await?;
        crate::media::south::adapter::postgres::Repository(self.0.clone(), files)
            .view(id)
            .await
    }
}
