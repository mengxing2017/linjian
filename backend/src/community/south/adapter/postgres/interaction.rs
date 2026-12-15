use super::Repository;
use crate::{
    business::{Actor, Error, Result},
    community::domain::interaction::PostInteractionState,
};
use serde_json::Value;
use uuid::Uuid;

impl Repository {
    pub async fn interaction_state(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
    ) -> Result<PostInteractionState> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(school)
            .await?;
        let value: Value = sqlx::query_scalar(
            "SELECT jsonb_build_object(
                'id',p.id,'school_id',p.school_id,'audit_status',p.audit_status,'visibility',p.visibility,'audience',p.audience,
                'like_count',(SELECT count(*) FROM post_reactions WHERE school_id=p.school_id AND post_id=p.id AND kind='like'),
                'comment_count',(SELECT count(*) FROM comments WHERE school_id=p.school_id AND post_id=p.id AND audit_status='approved' AND visibility='visible' AND NOT deleted),
                'liked',EXISTS(SELECT 1 FROM post_reactions WHERE school_id=p.school_id AND post_id=p.id AND account_id=$3 AND kind='like'),
                'collected',EXISTS(SELECT 1 FROM post_reactions WHERE school_id=p.school_id AND post_id=p.id AND account_id=$3 AND kind='collect'),
                'author_followed',EXISTS(SELECT 1 FROM follows WHERE school_id=p.school_id AND follower_id=$3 AND target_id=p.author_id),
                'can_interact',false,'can_share',false,'publicly_visible',linjian_post_public(p),
                'active_member',($5 OR EXISTS(SELECT 1 FROM miniapp_users u JOIN accounts a ON a.id=u.account_id JOIN school_memberships m ON m.account_id=a.id JOIN sessions se ON se.account_id=a.id WHERE a.id=$3 AND a.active AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal' AND m.school_id=p.school_id AND m.role<>'revoked' AND se.token_hash=$6 AND se.kind='miniapp' AND linjian_session_valid(se)))
            ) FROM posts p JOIN schools s ON s.id=p.school_id
            WHERE p.school_id=$1 AND p.id=$2 AND s.active AND p.visibility<>'deleted'
            AND ($5 OR EXISTS(SELECT 1 FROM accounts a JOIN school_memberships m ON m.account_id=a.id JOIN sessions se ON se.account_id=a.id WHERE a.id=$3 AND a.active AND m.school_id=p.school_id AND m.role<>'revoked' AND se.token_hash=$6 AND se.kind='miniapp' AND linjian_session_valid(se)))
            AND (p.author_id=$3 OR (NOT p.admin_author_only AND ($4 OR linjian_post_public(p))))",
        ).bind(school).bind(post).bind(actor.id)
            .bind(actor.has_permission(school,"content.post.read"))
            .bind(actor.is_admin_browser()).bind(&actor.session_hash)
            .fetch_optional(&self.0).await?.ok_or(Error::NotFound)?;
        let mut state: PostInteractionState =
            serde_json::from_value(value.clone()).map_err(|_| Error::Unavailable)?;
        state.set_capabilities(
            value["active_member"].as_bool().ok_or(Error::Unavailable)?
                && value["publicly_visible"]
                    .as_bool()
                    .ok_or(Error::Unavailable)?,
        );
        if !actor.is_admin_browser() {
            let verified: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM miniapp_phone_bindings WHERE account_id=$1 AND status='verified')")
                .bind(actor.id).fetch_one(&self.0).await?;
            state.phone_verification_required = !verified;
        }
        Ok(state)
    }
}

impl Repository {
    pub async fn react(&self, a: &Actor, s: Uuid, id: Uuid, kind: &str, add: bool) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        if add && kind == "like" {
            crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, a)
                .await?;
        }
        if add {
            let exists:Option<bool>=sqlx::query_scalar("SELECT true FROM posts WHERE school_id=$1 AND id=$2 AND linjian_post_public(posts) FOR SHARE").bind(s).bind(id).fetch_optional(&mut *tx).await?;
            if exists.is_none() {
                return Err(Error::NotFound);
            }
            sqlx::query("WITH changed AS (INSERT INTO post_reactions VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING post_id) INSERT INTO notifications(id,school_id,account_id,kind,object_id) SELECT $5,$1,p.author_id,'like',p.id FROM posts p JOIN changed c ON c.post_id=p.id WHERE p.author_id<>$3 AND $4='like'")
                .bind(s)
                .bind(id)
                .bind(a.id)
                .bind(kind)
                .bind(Uuid::now_v7())
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query("DELETE FROM post_reactions WHERE school_id=$1 AND post_id=$2 AND account_id=$3 AND kind=$4").bind(s).bind(id).bind(a.id).bind(kind).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(())
    }
    pub async fn reactions(&self, a: &Actor, s: Uuid) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        Ok(sqlx::query_scalar("SELECT to_jsonb(r)||jsonb_build_object('id',r.school_id::text||':'||r.account_id::text||':'||r.post_id::text||':'||r.kind) FROM post_reactions r JOIN posts p ON p.id=r.post_id WHERE r.school_id=$1 AND r.account_id=$2 AND linjian_post_public(p)").bind(s).bind(a.id).fetch_all(&self.0).await?)
    }
    pub async fn follow(&self, a: &Actor, s: Uuid, id: Uuid, add: bool) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        let mut accounts = vec![a.id, id];
        accounts.sort();
        accounts.dedup();
        for account in accounts {
            sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
                .bind(account)
                .execute(&mut *tx)
                .await?;
        }
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        if a.id != id {
            let (low, high) = if a.id < id { (a.id, id) } else { (id, a.id) };
            sqlx::query("INSERT INTO dm_peer_guards VALUES($1,$2,$3) ON CONFLICT DO NOTHING")
                .bind(s)
                .bind(low)
                .bind(high)
                .execute(&mut *tx)
                .await?;
            sqlx::query("SELECT 1 FROM dm_peer_guards WHERE school_id=$1 AND low_account_id=$2 AND high_account_id=$3 FOR UPDATE").bind(s).bind(low).bind(high).execute(&mut *tx).await?;
        }
        let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM school_memberships m JOIN accounts a ON a.id=m.account_id WHERE m.school_id=$1 AND a.id=$2 AND a.active AND m.role<>'revoked')").bind(s).bind(id).fetch_one(&mut *tx).await?;
        if !exists {
            return Err(Error::NotFound);
        }
        if add {
            sqlx::query("WITH changed AS (INSERT INTO follows VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING target_id) INSERT INTO notifications(id,school_id,account_id,kind,object_id) SELECT $4,$1,target_id,'follow',$2 FROM changed")
                .bind(s)
                .bind(a.id)
                .bind(id)
                .bind(Uuid::now_v7())
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query(
                "DELETE FROM follows WHERE school_id=$1 AND follower_id=$2 AND target_id=$3",
            )
            .bind(s)
            .bind(a.id)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }
    pub async fn follows(&self, a: &Actor, s: Uuid, search: Option<&str>) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        Ok(sqlx::query_scalar("SELECT jsonb_build_object('id',a.id,'display_name',coalesce((SELECT nickname FROM miniapp_users WHERE account_id=a.id),a.display_name)) FROM follows f JOIN accounts a ON a.id=f.target_id WHERE f.school_id=$1 AND f.follower_id=$2 AND a.lifecycle_state='active' AND strpos(lower(coalesce((SELECT nickname FROM miniapp_users WHERE account_id=a.id),a.display_name)),lower($3))>0 ORDER BY a.id").bind(s).bind(a.id).bind(search.unwrap_or_default()).fetch_all(&self.0).await?)
    }
}

impl crate::community::south::port::InteractionStore for Repository {
    async fn interaction_state(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
    ) -> Result<crate::community::domain::interaction::PostInteractionState> {
        Repository::interaction_state(self, actor, school, post).await
    }
    async fn react(&self, a: &Actor, s: Uuid, id: Uuid, kind: &str, add: bool) -> Result<()> {
        Repository::react(self, a, s, id, kind, add).await
    }
    async fn reactions(&self, a: &Actor, s: Uuid) -> Result<Vec<Value>> {
        Repository::reactions(self, a, s).await
    }
    async fn follow(&self, a: &Actor, s: Uuid, id: Uuid, add: bool) -> Result<()> {
        Repository::follow(self, a, s, id, add).await
    }
    async fn follows(&self, a: &Actor, s: Uuid, search: Option<&str>) -> Result<Vec<Value>> {
        Repository::follows(self, a, s, search).await
    }
}
