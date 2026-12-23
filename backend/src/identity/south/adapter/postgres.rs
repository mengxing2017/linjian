use crate::business::{Actor, Error, Grant, Result, SessionKind, hash, secret};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;
mod managed_accounts;
mod persistent_sessions;
#[derive(Clone)]
pub struct Repository(pub PgPool);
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
    pub async fn authenticate(&self, token: &str, kind: SessionKind) -> Result<Actor> {
        crate::observability::database::with_workload(
            crate::observability::database::Workload::Auth,
            self.authenticate_actor(token, kind),
        )
        .await
    }
    async fn authenticate_actor(&self, token: &str, kind: SessionKind) -> Result<Actor> {
        let mut connection = crate::observability::database::acquire(&self.0).await?;
        let _checkout = crate::observability::database::Checkout::new("authentication");
        let _stage = crate::observability::performance::Stage::new("authentication");
        let h = hash(token);
        // Miniapp idle/absolute expiry is governed by the session family and
        // renewed explicitly. Updating the shared access-token row on every read
        // needlessly serializes parallel homepage requests against session writes.
        // Browser sessions retain their sliding 30-minute activity window.
        let authentication_sql = if kind == SessionKind::AdminBrowser {
            "UPDATE sessions s SET last_seen_at=now() FROM accounts a WHERE s.account_id=a.id AND s.token_hash=$1 AND s.kind=$2 AND linjian_session_valid(s) AND a.active AND a.account_kind='ordinary' AND ($3 OR EXISTS(SELECT 1 FROM miniapp_users u WHERE u.account_id=a.id AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal')) RETURNING a.id,a.username,CASE WHEN $3 THEN a.display_name ELSE coalesce((SELECT nickname FROM miniapp_users WHERE account_id=a.id),a.display_name) END AS display_name,a.platform_admin,a.bound_school_id,s.csrf,s.login_origin"
        } else {
            "SELECT a.id,a.username,CASE WHEN $3 THEN a.display_name ELSE coalesce((SELECT nickname FROM miniapp_users WHERE account_id=a.id),a.display_name) END AS display_name,a.platform_admin,a.bound_school_id,s.csrf,s.login_origin FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=$1 AND s.kind=$2 AND linjian_session_valid(s) AND a.active AND a.account_kind='ordinary' AND EXISTS(SELECT 1 FROM miniapp_users u WHERE u.account_id=a.id AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal')"
        };
        let row = sqlx::query(authentication_sql)
            .bind(&h)
            .bind(kind.as_str())
            .bind(kind == SessionKind::AdminBrowser)
            .fetch_optional(&mut *connection)
            .await?;
        let row = match row {
            Some(row) => row,
            None if kind == SessionKind::Miniapp => {
                let expired: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sessions s JOIN accounts a ON a.id=s.account_id JOIN miniapp_users u ON u.account_id=a.id WHERE s.token_hash=$1 AND s.kind='miniapp' AND a.active AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal' AND s.expires_at<=now() AND EXISTS(SELECT 1 FROM miniapp_session_families f WHERE f.id=s.family_id AND f.revoked_at IS NULL))")
                    .bind(&h).fetch_one(&mut *connection).await?;
                return Err(if expired {
                    Error::SessionExpired
                } else {
                    Error::Unauthorized
                });
            }
            None => return Err(Error::Unauthorized),
        };
        let id: Uuid = row.get("id");
        let permissions = if kind == SessionKind::AdminBrowser {
            let value: Value = sqlx::query_scalar("SELECT coalesce(jsonb_object_agg(school_id::text,permissions),'{}'::jsonb) FROM (SELECT m.school_id,coalesce(jsonb_agg(p->>'key') FILTER (WHERE a.platform_admin OR ((p->'applicable_roles') ? m.role AND CASE WHEN o.effect='deny' THEN false WHEN o.effect='allow' THEN true ELSE coalesce((p->'default_by_role'->>m.role)::boolean,false) END)),'[]'::jsonb) AS permissions FROM school_memberships m JOIN schools s ON s.id=m.school_id JOIN accounts a ON a.id=m.account_id CROSS JOIN LATERAL jsonb_array_elements(forum_permission_catalog()) p LEFT JOIN school_member_permission_overrides o ON o.school_id=m.school_id AND o.account_id=m.account_id AND o.permission_key=p->>'key' WHERE m.account_id=$1 AND a.active AND s.active AND m.role IN ('admin','operator') GROUP BY m.school_id) scopes").bind(id).fetch_one(&mut *connection).await?;
            serde_json::from_value(value).map_err(|_| Error::Unavailable)?
        } else {
            Default::default()
        };
        let grants=sqlx::query("SELECT m.school_id,m.role FROM school_memberships m JOIN schools s ON s.id=m.school_id WHERE m.account_id=$1 AND s.active AND m.role<>'revoked'").bind(id).fetch_all(&mut *connection).await?.into_iter().map(|r|Grant{school_id:r.get("school_id"),role:if kind == SessionKind::AdminBrowser{r.get("role")}else{"member".into()}}).collect();
        Ok(Actor {
            id,
            username: row.get("username"),
            display_name: row.get("display_name"),
            platform_admin: kind == SessionKind::AdminBrowser && row.get("platform_admin"),
            bound_school_id: row.get("bound_school_id"),
            grants,
            permissions,
            csrf: row.get("csrf"),
            session_hash: h,
            request_id: String::new(),
            session_kind: kind,
            login_origin: row.get("login_origin"),
        })
    }
    pub async fn logout(&self, h: &str) -> Result<()> {
        sqlx::query("DELETE FROM sessions WHERE token_hash=$1 AND kind='admin_browser'")
            .bind(h)
            .execute(&self.0)
            .await?;
        Ok(())
    }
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

impl crate::identity::south::port::AuthenticationStore for Repository {
    async fn authenticate(&self, token: &str, kind: SessionKind) -> Result<Actor> {
        Repository::authenticate(self, token, kind).await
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
pub mod lifecycle;
