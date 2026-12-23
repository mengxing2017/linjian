use super::Repository;
use crate::business::{Actor, Error, Grant, Result, SessionKind, hash};
use serde_json::Value;
use sqlx::Row;
use uuid::Uuid;

impl Repository {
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
}

impl crate::identity::south::port::AuthenticationStore for Repository {
    async fn authenticate(&self, token: &str, kind: SessionKind) -> Result<Actor> {
        Repository::authenticate(self, token, kind).await
    }
}
