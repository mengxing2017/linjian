use super::Repository;
use crate::{
    business::{Actor, Error, Result},
    identity::domain::platform_admin::{DeleteBlock, delete_block},
};
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, Postgres, Row, Transaction};
use uuid::Uuid;

const EFFECTIVE_ADMIN: &str = "platform_admin AND active AND lifecycle_state='active' \
                              AND account_kind='ordinary' AND password_hash IS NOT NULL";
const PUBLIC_ACCOUNT: &str = "jsonb_build_object('id',id,'username',username, \
    'display_name',display_name,'active',active,'platform_admin',platform_admin, \
    'bound_school_id',bound_school_id)";

impl Repository {
    pub(super) async fn managed_account_transaction(
        &self,
        actor: &Actor,
    ) -> Result<Transaction<'static, Postgres>> {
        let mut transaction = self.0.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED")
            .execute(&mut *transaction)
            .await?;
        sqlx::query(
            "SELECT pg_advisory_xact_lock(hashtextextended('linjian.identity.managed_accounts',0))",
        )
        .execute(&mut *transaction)
        .await?;
        sqlx::query_scalar::<_, Uuid>(AssertSqlSafe(format!(
            "SELECT id FROM accounts WHERE id=$1 AND {EFFECTIVE_ADMIN} FOR UPDATE"
        )))
        .bind(actor.id)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or(Error::Forbidden)?;
        sqlx::query_scalar::<_, Uuid>(
            "SELECT account_id FROM sessions WHERE account_id=$1 AND token_hash=$2 \
             AND kind='admin_browser' AND linjian_session_valid(sessions) FOR SHARE",
        )
        .bind(actor.id)
        .bind(&actor.session_hash)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or(Error::Unauthorized)?;
        Ok(transaction)
    }

    pub(super) async fn list(&self, actor: Uuid) -> Result<Vec<Value>> {
        let rows = sqlx::query(AssertSqlSafe(format!(
            "SELECT id,platform_admin,{PUBLIC_ACCOUNT} AS account, \
             count(*) FILTER (WHERE {EFFECTIVE_ADMIN}) OVER () AS effective_count \
             FROM accounts WHERE password_hash IS NOT NULL OR platform_admin ORDER BY created_at DESC,id"
        )))
        .fetch_all(&self.0)
        .await?;
        Ok(rows
            .into_iter()
            .map(|row| {
                let mut account: Value = row.get("account");
                if row.get::<bool, _>("platform_admin") {
                    let block = delete_block(actor, row.get("id"), row.get("effective_count"));
                    account["can_delete"] = json!(block.is_none());
                    account["delete_disabled_reason"] =
                        json!(block.as_ref().map(DeleteBlock::code));
                }
                account
            })
            .collect())
    }

    pub(super) async fn create_managed(
        &self,
        actor: &Actor,
        username: &str,
        name: &str,
        password: &str,
        platform_admin: bool,
    ) -> Result<Value> {
        let mut transaction = self.managed_account_transaction(actor).await?;
        let id = Uuid::now_v7();
        let account = sqlx::query_scalar(AssertSqlSafe(format!(
            "INSERT INTO accounts(id,username,display_name,password_hash,platform_admin) \
             VALUES($1,$2,$3,$4,$5) ON CONFLICT ON CONSTRAINT accounts_username_key \
             DO NOTHING RETURNING {PUBLIC_ACCOUNT}"
        )))
        .bind(id)
        .bind(username)
        .bind(name)
        .bind(password)
        .bind(platform_admin)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or(Error::AccountUsernameConflict)?;
        if platform_admin {
            Self::audit_admin_change(&mut transaction, actor, id, "platform_admin.create").await?;
        }
        transaction.commit().await?;
        Ok(account)
    }

    pub(super) async fn delete_platform_admin(&self, actor: &Actor, target: Uuid) -> Result<()> {
        let mut transaction = self.managed_account_transaction(actor).await?;
        sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM accounts WHERE id=$1 AND platform_admin FOR UPDATE",
        )
        .bind(target)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or(Error::NotFound)?;
        let effective_count = Self::effective_admin_count(&mut transaction).await?;
        if let Some(block) = delete_block(actor.id, target, effective_count) {
            return Err(block.into());
        }
        sqlx::query(
            "UPDATE accounts SET platform_admin=false,active=false,password_hash=NULL,wx_openid=NULL, \
             lifecycle_state='cancelled',cancelled_at=now() WHERE id=$1",
        )
        .bind(target)
        .execute(&mut *transaction)
        .await?;
        Self::revoke_admin_sessions(&mut transaction, target, "platform_admin_deleted").await?;
        Self::audit_admin_change(&mut transaction, actor, target, "platform_admin.delete").await?;
        transaction.commit().await?;
        Ok(())
    }

    pub(super) async fn set_platform_admin_active(
        &self,
        actor: &Actor,
        target: Uuid,
        active: bool,
    ) -> Result<()> {
        let mut transaction = self.managed_account_transaction(actor).await?;
        let current: bool = sqlx::query_scalar(
            "SELECT active FROM accounts WHERE id=$1 AND platform_admin AND lifecycle_state='active' \
             AND account_kind='ordinary' AND password_hash IS NOT NULL FOR UPDATE",
        )
        .bind(target)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or(Error::NotFound)?;
        if current != active {
            if !active && Self::effective_admin_count(&mut transaction).await? < 2 {
                return Err(Error::LastPlatformAdmin);
            }
            sqlx::query("UPDATE accounts SET active=$2 WHERE id=$1")
                .bind(target)
                .bind(active)
                .execute(&mut *transaction)
                .await?;
            let action = if active {
                "platform_admin.enable"
            } else {
                Self::revoke_admin_sessions(&mut transaction, target, "platform_admin_disabled")
                    .await?;
                "platform_admin.disable"
            };
            Self::audit_admin_change(&mut transaction, actor, target, action).await?;
        }
        transaction.commit().await?;
        Ok(())
    }

    async fn effective_admin_count(transaction: &mut Transaction<'_, Postgres>) -> Result<i64> {
        Ok(sqlx::query_scalar(AssertSqlSafe(format!(
            "SELECT count(*) FROM accounts WHERE {EFFECTIVE_ADMIN}"
        )))
        .fetch_one(&mut **transaction)
        .await?)
    }

    async fn revoke_admin_sessions(
        transaction: &mut Transaction<'_, Postgres>,
        target: Uuid,
        reason: &str,
    ) -> Result<()> {
        Self::revoke_account_in(transaction, target, reason).await?;
        sqlx::query("DELETE FROM sessions WHERE account_id=$1")
            .bind(target)
            .execute(&mut **transaction)
            .await?;
        Ok(())
    }

    async fn audit_admin_change(
        transaction: &mut Transaction<'_, Postgres>,
        actor: &Actor,
        target: Uuid,
        action: &str,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO audit_events(id,actor_id,action,object_id,request_id) VALUES($1,$2,$3,$4,$5)",
        )
        .bind(Uuid::now_v7())
        .bind(actor.id)
        .bind(action)
        .bind(target)
        .bind(&actor.request_id)
        .execute(&mut **transaction)
        .await?;
        Ok(())
    }
}

impl Repository {
    pub async fn create(
        &self,
        username: &str,
        name: &str,
        password: &str,
        admin: bool,
    ) -> Result<Uuid> {
        let id = Uuid::now_v7();
        sqlx::query("INSERT INTO accounts(id,username,display_name,password_hash,platform_admin) VALUES($1,$2,$3,$4,$5)").bind(id).bind(username).bind(name).bind(password).bind(admin).execute(&self.0).await?;
        Ok(id)
    }
    pub async fn update(&self, actor: &Actor, id: Uuid, name: &str, active: bool) -> Result<()> {
        let mut tx = self.managed_account_transaction(actor).await?;
        let n = sqlx::query(
            "UPDATE accounts SET display_name=$2,active=$3 WHERE id=$1 AND NOT platform_admin AND (password_hash IS NOT NULL)",
        )
        .bind(id)
        .bind(name)
        .bind(active)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if n == 0 {
            return Err(Error::Forbidden);
        }
        Self::revoke_account_in(&mut tx, id, "account_updated").await?;
        sqlx::query("DELETE FROM sessions WHERE account_id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO audit_events(id,actor_id,action,object_id) VALUES($1,$2,'account.update',$3)").bind(Uuid::now_v7()).bind(actor.id).bind(id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn reset_password(&self, actor: &Actor, id: Uuid, password: &str) -> Result<()> {
        let mut tx = self.managed_account_transaction(actor).await?;
        let changed=sqlx::query("UPDATE accounts SET password_hash=$2 WHERE id=$1 AND (password_hash IS NOT NULL OR platform_admin)")
            .bind(id)
            .bind(password)
            .execute(&mut *tx)
            .await?.rows_affected();
        if changed == 0 {
            return Err(Error::NotFound);
        }
        Self::revoke_account_in(&mut tx, id, "password_reset").await?;
        sqlx::query("DELETE FROM sessions WHERE account_id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn profile(&self, id: Uuid, name: &str) -> Result<Value> {
        sqlx::query("UPDATE accounts SET display_name=$2 WHERE id=$1")
            .bind(id)
            .bind(name)
            .execute(&self.0)
            .await?;
        Ok(json!({"display_name":name}))
    }
}

impl crate::identity::south::port::ManagedAccountStore for Repository {
    async fn create(
        &self,
        username: &str,
        name: &str,
        password: &str,
        admin: bool,
    ) -> Result<Uuid> {
        Repository::create(self, username, name, password, admin).await
    }
    async fn create_managed(
        &self,
        actor: &Actor,
        username: &str,
        name: &str,
        password: &str,
        platform_admin: bool,
    ) -> Result<Value> {
        Repository::create_managed(self, actor, username, name, password, platform_admin).await
    }
    async fn delete_platform_admin(&self, actor: &Actor, id: Uuid) -> Result<()> {
        Repository::delete_platform_admin(self, actor, id).await
    }
    async fn set_platform_admin_active(
        &self,
        actor: &Actor,
        target: Uuid,
        active: bool,
    ) -> Result<()> {
        Repository::set_platform_admin_active(self, actor, target, active).await
    }
    async fn list(&self, actor: Uuid) -> Result<Vec<Value>> {
        Repository::list(self, actor).await
    }
    async fn update(&self, actor: &Actor, id: Uuid, name: &str, active: bool) -> Result<()> {
        Repository::update(self, actor, id, name, active).await
    }
    async fn reset_password(&self, actor: &Actor, id: Uuid, password: &str) -> Result<()> {
        Repository::reset_password(self, actor, id, password).await
    }
    async fn profile(&self, id: Uuid, name: &str) -> Result<Value> {
        Repository::profile(self, id, name).await
    }
}
