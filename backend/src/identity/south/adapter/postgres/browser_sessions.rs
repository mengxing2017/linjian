use super::Repository;
use crate::business::{Actor, Error, Result, SessionKind, hash, secret};
use uuid::Uuid;

impl Repository {
    pub async fn session(
        &self,
        id: Uuid,
        kind: SessionKind,
        origin: Option<&str>,
    ) -> Result<(String, Actor)> {
        let mut tx = self.0.begin().await?;
        sqlx::query(
            "SELECT id FROM accounts WHERE id=$1 AND active AND account_kind='ordinary' FOR UPDATE",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::Unauthorized)?;
        if kind == SessionKind::Miniapp {
            let (_, status, _) =
                crate::miniapp_users::south::adapter::postgres::lock_user(&mut tx, id).await?;
            if status != "normal" {
                return Err(
                    crate::miniapp_users::south::adapter::postgres::banned_error(&mut tx, id)
                        .await?,
                );
            }
        }
        let token = if kind == SessionKind::Miniapp {
            let app: String =
                sqlx::query_scalar("SELECT app_id FROM miniapp_identities WHERE account_id=$1")
                    .bind(id)
                    .fetch_one(&mut *tx)
                    .await?;
            Self::miniapp_credentials_in(&mut tx, id, &app).await?["access_token"]
                .as_str()
                .ok_or(Error::Unauthorized)?
                .to_owned()
        } else {
            Self::browser_session_in(&mut tx, id, origin).await?
        };
        tx.commit().await?;
        let actor = self.authenticate(&token, kind).await?;
        Ok((token, actor))
    }
    async fn browser_session_in(
        connection: &mut sqlx::PgConnection,
        id: Uuid,
        origin: Option<&str>,
    ) -> Result<String> {
        let token = secret();
        sqlx::query("INSERT INTO sessions(token_hash,account_id,csrf,expires_at,kind,login_origin) VALUES($1,$2,$3,now()+interval '8 hours',$4,$5)").bind(hash(&token)).bind(id).bind(secret()).bind(SessionKind::AdminBrowser.as_str()).bind(origin).execute(connection).await?;
        Ok(token)
    }
    pub async fn logout(&self, h: &str) -> Result<()> {
        sqlx::query("DELETE FROM sessions WHERE token_hash=$1 AND kind='admin_browser'")
            .bind(h)
            .execute(&self.0)
            .await?;
        Ok(())
    }
}

impl crate::identity::south::port::BrowserSessionStore for Repository {
    async fn session(
        &self,
        id: Uuid,
        kind: SessionKind,
        origin: Option<&str>,
    ) -> Result<(String, Actor)> {
        Repository::session(self, id, kind, origin).await
    }
    async fn logout(&self, h: &str) -> Result<()> {
        Repository::logout(self, h).await
    }
}
