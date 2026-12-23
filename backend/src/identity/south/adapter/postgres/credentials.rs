use super::Repository;
use crate::business::{Error, Result};
use sqlx::Row;
use uuid::Uuid;

impl Repository {
    pub async fn account(&self, username: &str) -> Result<Option<(Uuid, String)>> {
        let row=sqlx::query("SELECT id,password_hash FROM accounts WHERE username=$1 AND active AND account_kind='ordinary' AND password_hash IS NOT NULL").bind(username).fetch_optional(&self.0).await?;
        Ok(row.map(|r| (r.get("id"), r.get("password_hash"))))
    }
    pub async fn login_account(
        &self,
        username: &str,
    ) -> Result<Option<crate::identity::domain::LoginAccount>> {
        let row = sqlx::query(
            "SELECT id,active,account_kind,password_hash FROM accounts WHERE username=$1",
        )
        .bind(username)
        .fetch_optional(&self.0)
        .await?;
        Ok(row.map(|row| crate::identity::domain::LoginAccount {
            id: row.get("id"),
            active: row.get("active"),
            account_kind: row.get("account_kind"),
            password_hash: row.get("password_hash"),
        }))
    }
    pub async fn throttle(&self, username: &str) -> Result<()> {
        let retry: Option<i64> = sqlx::query_scalar("SELECT GREATEST(1,ceil(extract(epoch FROM reset_at-clock_timestamp())))::bigint FROM login_attempts WHERE username=$1 AND failures>=10 AND reset_at>now()").bind(username).fetch_optional(&self.0).await?;
        if let Some(seconds) = retry {
            Err(Error::CaptchaRateLimited(seconds as u64))
        } else {
            Ok(())
        }
    }
    pub async fn failed(&self, username: &str) -> Result<()> {
        sqlx::query("INSERT INTO login_attempts VALUES($1,1,now()+interval '15 minutes') ON CONFLICT(username) DO UPDATE SET failures=CASE WHEN login_attempts.reset_at<now() THEN 1 ELSE login_attempts.failures+1 END,reset_at=CASE WHEN login_attempts.reset_at<now() THEN now()+interval '15 minutes' ELSE login_attempts.reset_at END").bind(username).execute(&self.0).await?;
        Ok(())
    }
}

impl crate::identity::south::port::CredentialStore for Repository {
    async fn account(&self, username: &str) -> Result<Option<(Uuid, String)>> {
        Repository::account(self, username).await
    }
    async fn login_account(
        &self,
        username: &str,
    ) -> Result<Option<crate::identity::domain::LoginAccount>> {
        Repository::login_account(self, username).await
    }
    async fn throttle(&self, username: &str) -> Result<()> {
        Repository::throttle(self, username).await
    }
    async fn failed(&self, username: &str) -> Result<()> {
        Repository::failed(self, username).await
    }
}
