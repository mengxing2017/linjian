use super::Repository;
use crate::business::{Error, Result, hash, secret};
use crate::identity::{domain::miniapp::Refresh, south::adapter::session_cipher};
use serde_json::{Value, json};
use sqlx::{PgConnection, Row};
use uuid::Uuid;

impl Repository {
    // Rotation/revocation are writes. Keep their atomicity locks, but bound
    // contention locally as well as through the HTTP deadline.
    async fn session_change_transaction(
        &self,
    ) -> Result<sqlx::Transaction<'static, sqlx::Postgres>> {
        let mut transaction = self.0.begin().await?;
        sqlx::query("SET LOCAL lock_timeout='500ms'")
            .execute(&mut *transaction)
            .await?;
        sqlx::query("SET LOCAL statement_timeout='2s'")
            .execute(&mut *transaction)
            .await?;
        Ok(transaction)
    }

    pub async fn reauthenticate_miniapp(
        &self,
        input: &crate::identity::domain::miniapp::Reauthenticate,
        app: &str,
        openid: &str,
    ) -> Result<Value> {
        let digest = hash(&input.refresh_token);
        let mut transaction = self.session_change_transaction().await?;
        let account: Uuid = sqlx::query_scalar("SELECT f.account_id FROM miniapp_refresh_tokens t JOIN miniapp_session_families f ON f.id=t.family_id WHERE t.token_hash=$1")
            .bind(&digest).fetch_optional(&mut *transaction).await?.ok_or(Error::Unauthorized)?;
        let identity: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM miniapp_identities WHERE account_id=$1 AND app_id=$2 AND openid=$3)")
            .bind(account).bind(app).bind(openid).fetch_one(&mut *transaction).await?;
        if !identity {
            return Err(Error::Policy("miniapp_identity_changed"));
        }
        let (school, status, _) =
            crate::miniapp_users::south::adapter::postgres::lock_user(&mut transaction, account)
                .await?;
        if status != "normal" {
            return Err(
                crate::miniapp_users::south::adapter::postgres::banned_error(
                    &mut transaction,
                    account,
                )
                .await?,
            );
        }
        let eligible: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts a JOIN miniapp_onboarding o ON o.account_id=a.id WHERE a.id=$1 AND a.active AND a.account_kind='ordinary' AND o.completed_at IS NOT NULL)")
            .bind(account).fetch_one(&mut *transaction).await?;
        if !eligible {
            return Err(Error::SessionRevoked);
        }
        let school = school.ok_or(Error::SchoolUnavailable)?;
        sqlx::query("SELECT id FROM schools WHERE id=$1 AND active FOR SHARE")
            .bind(school)
            .fetch_optional(&mut *transaction)
            .await?
            .ok_or(Error::SchoolUnavailable)?;
        let member: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM school_memberships WHERE account_id=$1 AND school_id=$2 AND role<>'revoked')")
            .bind(account).bind(school).fetch_one(&mut *transaction).await?;
        if !member {
            return Err(Error::Forbidden);
        }
        let row = sqlx::query("SELECT f.id,f.app_id,f.revoked_at,f.revoke_reason,f.idle_expires_at<=now() OR f.expires_at<=now() AS expired,f.expires_at>now()-interval '30 days' AS retained,t.consumed_at,t.request_key,t.result,t.result_expires_at>now() AS recoverable FROM miniapp_refresh_tokens t JOIN miniapp_session_families f ON f.id=t.family_id WHERE t.token_hash=$1 FOR UPDATE OF f,t")
            .bind(&digest).fetch_optional(&mut *transaction).await?.ok_or(Error::Unauthorized)?;
        if row.get::<String, _>("app_id") != app {
            return Err(Error::Policy("miniapp_identity_changed"));
        }
        if row
            .get::<Option<chrono::DateTime<chrono::Utc>>, _>("revoked_at")
            .is_some()
        {
            if row.get::<Option<String>, _>("revoke_reason").as_deref() == Some("reauthenticated")
                && row.get::<Option<Uuid>, _>("request_key") == Some(input.request_key)
                && row.get::<Option<bool>, _>("recoverable") == Some(true)
                && let Some(result) = row.get::<Option<Vec<u8>>, _>("result")
            {
                let result = session_cipher::decrypt(&input.refresh_token, &result)?;
                let valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sessions s WHERE token_hash=$1 AND linjian_session_valid(s))")
                    .bind(hash(result["access_token"].as_str().ok_or(Error::Unavailable)?)).fetch_one(&mut *transaction).await?;
                if !valid {
                    return Err(Error::SessionRevoked);
                }
                transaction.commit().await?;
                return Ok(result);
            }
            return Err(Error::SessionRevoked);
        }
        if !row.get::<bool, _>("expired") || !row.get::<bool, _>("retained") {
            return Err(Error::RefreshExpired);
        }
        if row
            .get::<Option<chrono::DateTime<chrono::Utc>>, _>("consumed_at")
            .is_some()
        {
            Self::revoke_family_in(&mut transaction, row.get("id"), "refresh_reused").await?;
            transaction.commit().await?;
            return Err(Error::RefreshReused);
        }
        let result = Self::miniapp_credentials_in(&mut transaction, account, app).await?;
        let replacement: Uuid = result["family_id"]
            .as_str()
            .ok_or(Error::Unavailable)?
            .parse()
            .map_err(|_| Error::Unavailable)?;
        sqlx::query("UPDATE miniapp_session_families SET revoked_at=now(),revoke_reason='reauthenticated',replacement_id=$2 WHERE id=$1")
            .bind(row.get::<Uuid,_>("id")).bind(replacement).execute(&mut *transaction).await?;
        sqlx::query("DELETE FROM sessions WHERE family_id=$1")
            .bind(row.get::<Uuid, _>("id"))
            .execute(&mut *transaction)
            .await?;
        sqlx::query("UPDATE miniapp_refresh_tokens SET consumed_at=now(),request_key=$2,result=$3,result_expires_at=now()+interval '60 seconds' WHERE token_hash=$1")
            .bind(&digest).bind(input.request_key).bind(session_cipher::encrypt(&input.refresh_token,&result)?).execute(&mut *transaction).await?;
        transaction.commit().await?;
        Ok(result)
    }

    pub async fn miniapp_credentials_in(
        connection: &mut PgConnection,
        account: Uuid,
        app: &str,
    ) -> Result<Value> {
        let valid: bool=sqlx::query_scalar("SELECT active AND lifecycle_state='active' AND account_kind='ordinary' FROM accounts WHERE id=$1 FOR UPDATE").bind(account).fetch_one(&mut *connection).await?;
        if !valid {
            return Err(Error::Policy("account_cancelled"));
        }
        let family = Uuid::now_v7();
        sqlx::query("INSERT INTO miniapp_session_families(id,account_id,app_id) VALUES($1,$2,$3)")
            .bind(family)
            .bind(account)
            .bind(app)
            .execute(&mut *connection)
            .await?;
        Self::issue_in(connection, account, family).await
    }

    async fn issue_in(connection: &mut PgConnection, account: Uuid, family: Uuid) -> Result<Value> {
        let access = secret();
        let refresh = secret();
        let expires: chrono::DateTime<chrono::Utc> = sqlx::query_scalar("INSERT INTO sessions(token_hash,account_id,csrf,expires_at,kind,family_id) VALUES($1,$2,$3,LEAST(now()+interval '2 hours',(SELECT expires_at FROM miniapp_session_families WHERE id=$4)),'miniapp',$4) RETURNING expires_at")
            .bind(hash(&access)).bind(account).bind(secret()).bind(family).fetch_one(&mut *connection).await?;
        sqlx::query("INSERT INTO miniapp_refresh_tokens(token_hash,family_id) VALUES($1,$2)")
            .bind(hash(&refresh))
            .bind(family)
            .execute(&mut *connection)
            .await?;
        let row = sqlx::query(
            "SELECT idle_expires_at,expires_at FROM miniapp_session_families WHERE id=$1",
        )
        .bind(family)
        .fetch_one(&mut *connection)
        .await?;
        let user: Value = sqlx::query_scalar("SELECT jsonb_build_object('id',a.id,'username',a.username,'display_name',u.nickname,'platform_admin',false,'bound_school_id',a.bound_school_id,'grants',(SELECT coalesce(jsonb_agg(jsonb_build_object('school_id',m.school_id,'role','member')),'[]'::jsonb) FROM school_memberships m JOIN schools s ON s.id=m.school_id WHERE m.account_id=a.id AND s.active AND m.role<>'revoked')) FROM accounts a JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=$1")
            .bind(account).fetch_one(&mut *connection).await?;
        Ok(
            json!({"access_token":access,"access_expires_at":expires,"refresh_token":refresh,"refresh_idle_expires_at":row.get::<chrono::DateTime<chrono::Utc>,_>("idle_expires_at"),"family_expires_at":row.get::<chrono::DateTime<chrono::Utc>,_>("expires_at"),"family_id":family,"user":user}),
        )
    }

    pub async fn refresh_miniapp(&self, input: &Refresh) -> Result<Value> {
        let digest = hash(&input.refresh_token);
        let mut transaction = self.session_change_transaction().await?;
        let account: Uuid = sqlx::query_scalar("SELECT f.account_id FROM miniapp_refresh_tokens t JOIN miniapp_session_families f ON f.id=t.family_id WHERE t.token_hash=$1")
            .bind(&digest).fetch_optional(&mut *transaction).await?.ok_or(Error::Unauthorized)?;
        // Refresh changes only session state: shared identity fences permit other
        // readers/refreshes while still excluding banning, school changes and cancellation.
        let identity = sqlx::query("SELECT a.bound_school_id,a.lifecycle_state,a.active AND a.account_kind='ordinary' AS active,linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp()) AS status FROM accounts a JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=$1 FOR SHARE OF a,u")
            .bind(account).fetch_optional(&mut *transaction).await?.ok_or(Error::NotFound)?;
        if identity.get::<String, _>("lifecycle_state") != "active" {
            return Err(Error::Policy("account_cancelled"));
        }
        let school: Option<Uuid> = identity.get("bound_school_id");
        let status: String = identity.get("status");
        let row = sqlx::query("SELECT f.id,f.revoked_at IS NOT NULL AS revoked,f.idle_expires_at<=now() OR f.expires_at<=now() AS expired,t.consumed_at IS NOT NULL AS consumed,t.request_key,t.result,t.result_expires_at>now() AS recoverable FROM miniapp_refresh_tokens t JOIN miniapp_session_families f ON f.id=t.family_id WHERE t.token_hash=$1 FOR UPDATE OF f,t")
            .bind(&digest).fetch_optional(&mut *transaction).await?.ok_or(Error::Unauthorized)?;
        if row.get::<bool, _>("revoked") {
            return Err(Error::SessionRevoked);
        }
        if row.get::<bool, _>("expired") {
            if row.get::<bool, _>("consumed") {
                Self::revoke_family_in(&mut transaction, row.get("id"), "refresh_reused").await?;
                transaction.commit().await?;
                return Err(Error::RefreshReused);
            }
            return Err(Error::RefreshExpired);
        }
        if status != "normal" {
            return Err(Error::MiniappBanned);
        }
        if !identity.get::<bool, _>("active") {
            return Err(Error::SessionRevoked);
        }
        let school = school.ok_or(Error::SchoolUnavailable)?;
        sqlx::query("SELECT id FROM schools WHERE id=$1 AND active FOR SHARE")
            .bind(school)
            .fetch_optional(&mut *transaction)
            .await?
            .ok_or(Error::SchoolUnavailable)?;
        let member: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM school_memberships WHERE account_id=$1 AND school_id=$2 AND role<>'revoked')")
            .bind(account).bind(school).fetch_one(&mut *transaction).await?;
        if !member {
            return Err(Error::Forbidden);
        }
        let family: Uuid = row.get("id");
        if row.get::<bool, _>("consumed") {
            if row.get::<Option<Uuid>, _>("request_key") == Some(input.request_key)
                && row.get::<Option<bool>, _>("recoverable") == Some(true)
                && let Some(result) = row.get::<Option<Vec<u8>>, _>("result")
            {
                let value = session_cipher::decrypt(&input.refresh_token, &result)?;
                transaction.commit().await?;
                return Ok(value);
            }
            Self::revoke_family_in(&mut transaction, family, "refresh_reused").await?;
            transaction.commit().await?;
            return Err(Error::RefreshReused);
        }
        sqlx::query("UPDATE miniapp_session_families SET last_refreshed_at=now(),idle_expires_at=LEAST(now()+interval '180 days',expires_at) WHERE id=$1")
            .bind(family).execute(&mut *transaction).await?;
        let result = Self::issue_in(&mut transaction, account, family).await?;
        sqlx::query("UPDATE miniapp_refresh_tokens SET consumed_at=now(),request_key=$2,result=$3,result_expires_at=now()+interval '60 seconds' WHERE token_hash=$1")
            .bind(digest).bind(input.request_key).bind(session_cipher::encrypt(&input.refresh_token, &result)?).execute(&mut *transaction).await?;
        transaction.commit().await?;
        Ok(result)
    }

    pub async fn revoke_family_in(
        connection: &mut PgConnection,
        family: Uuid,
        reason: &str,
    ) -> Result<()> {
        let families: Vec<Uuid> = sqlx::query_scalar("WITH RECURSIVE chain AS (SELECT id,replacement_id FROM miniapp_session_families WHERE id=$1 UNION SELECT f.id,f.replacement_id FROM miniapp_session_families f JOIN chain c ON f.id=c.replacement_id) SELECT id FROM chain")
            .bind(family).fetch_all(&mut *connection).await?;
        sqlx::query("UPDATE miniapp_session_families SET revoked_at=coalesce(revoked_at,now()),revoke_reason=CASE WHEN revoke_reason='reauthenticated' THEN $2 ELSE coalesce(revoke_reason,$2) END WHERE id=ANY($1)")
            .bind(&families).bind(reason).execute(&mut *connection).await?;
        sqlx::query("DELETE FROM sessions WHERE family_id=ANY($1)")
            .bind(&families)
            .execute(connection)
            .await?;
        Ok(())
    }

    pub async fn revoke_account_in(
        connection: &mut PgConnection,
        account: Uuid,
        reason: &str,
    ) -> Result<()> {
        sqlx::query("UPDATE miniapp_session_families SET revoked_at=now(),revoke_reason=$2 WHERE account_id=$1 AND revoked_at IS NULL")
            .bind(account).bind(reason).execute(connection).await?;
        Ok(())
    }

    pub async fn logout_miniapp(&self, refresh: &str) -> Result<()> {
        let mut transaction = self.session_change_transaction().await?;
        let row = sqlx::query("SELECT f.account_id,f.id FROM miniapp_refresh_tokens t JOIN miniapp_session_families f ON f.id=t.family_id WHERE t.token_hash=$1")
            .bind(hash(refresh)).fetch_optional(&mut *transaction).await?;
        if let Some(row) = row {
            sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
                .bind(row.get::<Uuid, _>("account_id"))
                .execute(&mut *transaction)
                .await?;
            Self::revoke_family_in(&mut transaction, row.get("id"), "logout").await?;
        }
        transaction.commit().await?;
        Ok(())
    }

    pub async fn cleanup_sessions(&self) -> Result<()> {
        sqlx::query("UPDATE miniapp_refresh_tokens SET result=NULL WHERE token_hash IN (SELECT token_hash FROM miniapp_refresh_tokens WHERE result IS NOT NULL AND result_expires_at<=now() LIMIT 1000 FOR UPDATE SKIP LOCKED)")
            .execute(&self.0).await?;
        sqlx::query(
            "DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE (kind='miniapp' AND expires_at<now()-interval '1 day') OR (kind='admin_browser' AND expires_at<now()) ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)",
        )
        .execute(&self.0)
        .await?;
        sqlx::query("DELETE FROM login_attempts WHERE username IN (SELECT username FROM login_attempts WHERE reset_at<now() ORDER BY reset_at LIMIT 1000 FOR UPDATE SKIP LOCKED)").execute(&self.0).await?;
        sqlx::query("UPDATE blocked_word_imports SET rows='[]',errors='[]' WHERE id IN (SELECT id FROM blocked_word_imports WHERE result IS NULL AND expires_at<now() AND (rows<>'[]'::jsonb OR errors<>'[]'::jsonb) LIMIT 100 FOR UPDATE SKIP LOCKED)").execute(&self.0).await?;
        sqlx::query("UPDATE home_menu_imports SET rows='[]',errors='[]' WHERE id IN (SELECT id FROM home_menu_imports WHERE result IS NULL AND expires_at<now() AND (rows<>'[]'::jsonb OR errors<>'[]'::jsonb) LIMIT 100 FOR UPDATE SKIP LOCKED)").execute(&self.0).await?;
        let mut transaction = self.0.begin().await?;
        let accounts: Vec<Uuid> = sqlx::query_scalar("SELECT a.id FROM accounts a WHERE EXISTS(SELECT 1 FROM miniapp_session_families f WHERE f.account_id=a.id AND f.expires_at<now()-interval '30 days') ORDER BY a.id LIMIT 50 FOR UPDATE SKIP LOCKED")
            .fetch_all(&mut *transaction).await?;
        let expired: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM miniapp_session_families WHERE account_id=ANY($1) AND expires_at<now()-interval '30 days' ORDER BY expires_at LIMIT 500 FOR UPDATE")
            .bind(&accounts).fetch_all(&mut *transaction).await?;
        sqlx::query(
            "UPDATE miniapp_session_families SET replacement_id=NULL WHERE replacement_id=ANY($1)",
        )
        .bind(&expired)
        .execute(&mut *transaction)
        .await?;
        sqlx::query("DELETE FROM sessions WHERE family_id=ANY($1)")
            .bind(&expired)
            .execute(&mut *transaction)
            .await?;
        sqlx::query("DELETE FROM miniapp_session_families WHERE id=ANY($1)")
            .bind(&expired)
            .execute(&mut *transaction)
            .await?;
        transaction.commit().await?;
        Ok(())
    }
}

impl crate::identity::south::port::MiniappSessionStore for Repository {
    async fn reauthenticate_miniapp(
        &self,
        input: &crate::identity::domain::miniapp::Reauthenticate,
        app: &str,
        openid: &str,
    ) -> Result<Value> {
        Repository::reauthenticate_miniapp(self, input, app, openid).await
    }
    async fn refresh_miniapp(
        &self,
        input: &crate::identity::domain::miniapp::Refresh,
    ) -> Result<Value> {
        Repository::refresh_miniapp(self, input).await
    }
    async fn logout_miniapp(&self, refresh: &str) -> Result<()> {
        Repository::logout_miniapp(self, refresh).await
    }
}
