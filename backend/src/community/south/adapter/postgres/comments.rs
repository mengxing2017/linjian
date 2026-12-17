use super::*;

pub(super) async fn lock_live_post(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    school: Uuid,
    comment: Uuid,
) -> Result<()> {
    // Keep the same parent -> child lock order as post deletion's cascade.
    sqlx::query("SELECT p.id FROM posts p WHERE p.school_id=$1 AND p.id=(SELECT c.post_id FROM comments c WHERE c.school_id=$1 AND c.id=$2) AND p.visibility<>'deleted' FOR SHARE OF p")
        .bind(school).bind(comment).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    Ok(())
}

impl Repository {
    pub async fn comments(
        &self,
        a: &Actor,
        s: Uuid,
        id: Option<Uuid>,
        p: Page,
    ) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        let (l, o) = p.fetch_bounds()?;
        if let Some(post) = id
            && self.post_disliked(a, s, post).await?
        {
            return Ok(Vec::new());
        }
        if let Some(post) = id {
            let rows: Vec<Value> = sqlx::query_scalar(include_str!("comment_list.sql"))
                .bind(s)
                .bind(post)
                .bind(a.id)
                .bind(p.status)
                .bind(l)
                .bind(o)
                .bind(format!("%{}%", p.search.unwrap_or_default()))
                .bind(p.visibility)
                .fetch_all(&self.0)
                .await?;
            return Ok(rows
                .into_iter()
                .map(crate::community::domain::post_text::project_reference)
                .map(crate::community::domain::comment_projection::project)
                .collect());
        }
        let rows: Vec<Value> = sqlx::query_scalar("SELECT (CASE WHEN $2::uuid IS NULL THEN linjian_comment_document(c) ELSE linjian_comment_document(c,$4) END)||jsonb_build_object('_post',CASE WHEN p.visibility<>'deleted' AND (($3 AND forum_has_permission($4,$1,'content.post.read')) OR p.author_id=$4 OR (linjian_post_public(p))) THEN jsonb_build_object('title',p.title,'content',p.content,'images',linjian_post_image_urls(p.id)) ELSE NULL END)||CASE WHEN $3 THEN forum_decision_details(c.school_id,c.id,'comment',c.decision_revision,c.audit_status) ELSE '{}'::jsonb END FROM comments c JOIN posts p ON p.id=c.post_id JOIN accounts a ON a.id=c.author_id WHERE c.school_id=$1 AND p.visibility<>'deleted' AND ($2::uuid IS NULL OR linjian_comment_readable(c,$4)) AND ($2::uuid IS NULL OR c.post_id=$2) AND NOT c.deleted AND ($3 OR ((p.author_id=$4 OR linjian_post_public(p)) AND c.visibility='visible' AND (c.audit_status='approved' OR c.author_id=$4))) AND ($9::text IS NULL OR $9='' OR c.visibility=$9) AND ($5::text IS NULL OR $5='' OR c.audit_status=$5) AND ($8='%%' OR (a.lifecycle_state='active' AND EXISTS(SELECT 1 FROM accounts owner WHERE owner.id=p.author_id AND owner.lifecycle_state='active'))) AND (c.content ILIKE $8 OR (p.visibility<>'deleted' AND (($3 AND forum_has_permission($4,$1,'content.post.read')) OR (linjian_post_public(p))) AND (p.title ILIKE $8 OR p.content ILIKE $8))) ORDER BY c.created_at DESC,c.id DESC LIMIT $6 OFFSET $7").bind(s).bind(id).bind(a.is_admin_browser() && a.has_permission(s,"content.comment.read")).bind(a.id).bind(p.status).bind(l).bind(o).bind(format!("%{}%",p.search.unwrap_or_default())).bind(p.visibility).fetch_all(&self.0).await?;
        Ok(rows
            .into_iter()
            .map(crate::community::domain::post_text::project_reference)
            .map(crate::community::domain::comment_projection::project)
            .collect())
    }
    pub async fn comment(&self, a: &Actor, s: Uuid, id: Uuid, v: CommentInput) -> Result<Value> {
        if self.post_disliked(a, s, id).await? {
            return Err(Error::NotFound);
        }
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        let _held = crate::observability::performance::Stage::new("comment_create_hold");
        let _checkout = crate::observability::database::Checkout::new("comment_transaction");
        let participants: Vec<Uuid> = sqlx::query_scalar("SELECT p.author_id FROM posts p WHERE p.id=$1 AND p.school_id=$2 UNION SELECT c.author_id FROM comments c WHERE c.id=$3 AND c.post_id=$1 AND c.school_id=$2")
            .bind(id).bind(s).bind(v.parent_id).fetch_all(&mut *tx).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write_with_accounts(
            &mut tx,
            a,
            s,
            &participants,
        )
        .await?;
        crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, a).await?;
        let _post=sqlx::query("SELECT p.author_id FROM posts p WHERE p.id=$1 AND p.school_id=$2 AND p.author_id=ANY($3) AND linjian_post_public(p) FOR SHARE OF p").bind(id).bind(s).bind(&participants).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        if let Some(parent) = v.parent_id {
            let valid:Option<bool>=sqlx::query_scalar("SELECT true FROM comments c JOIN accounts author ON author.id=c.author_id WHERE c.id=$1 AND c.post_id=$2 AND c.school_id=$3 AND author.id=ANY($5) AND c.audit_status='approved' AND c.visibility='visible' AND NOT c.deleted AND author.lifecycle_state='active' AND NOT linjian_comment_disliked(c.school_id,c.id,$4) FOR SHARE OF c,author").bind(parent).bind(id).bind(s).bind(a.id).bind(&participants).fetch_optional(&mut *tx).await?;
            if valid.is_none() {
                return Err(Error::NotFound);
            }
        }
        let cid = Uuid::now_v7();
        let policy = decisions::policy(&mut tx, s, true).await?;
        let status = if policy.mode == crate::community::domain::moderation::AuditMode::Auto {
            "approved"
        } else {
            "pending"
        };
        let item: Value=sqlx::query_scalar("INSERT INTO comments(id,school_id,post_id,author_id,parent_id,content,audit_status) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING to_jsonb(comments)").bind(cid).bind(s).bind(id).bind(a.id).bind(v.parent_id).bind(v.content.trim()).bind(status).fetch_one(&mut *tx).await?;
        if status == "approved" {
            decisions::record(
                &mut tx,
                &item,
                true,
                None,
                "approved",
                "学校自动审核策略",
                Some(policy.revision),
            )
            .await?;
            sqlx::query("INSERT INTO audit_events(id,school_id,actor_id,action,object_id,detail,request_id) VALUES($1,$2,NULL,'moderation.automatic',$3,$4,'system-policy')")
                .bind(Uuid::now_v7()).bind(s).bind(cid).bind(json!({"decision_source":"automatic","policy_revision":policy.revision,"object_kind":"comment"})).execute(&mut *tx).await?;
            sqlx::query("SELECT linjian_comment_notifications($1)")
                .bind(cid)
                .execute(&mut *tx)
                .await?;
        }
        let item: Value =
            sqlx::query_scalar("SELECT linjian_comment_document(c,$2) FROM comments c WHERE id=$1")
                .bind(cid)
                .bind(a.id)
                .fetch_one(&mut *tx)
                .await?;
        crate::observability::database::commit(tx).await?;
        Ok(crate::community::domain::comment_projection::project(item))
    }
    pub async fn comment_visibility(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: crate::community::domain::SetCommentVisibility,
    ) -> Result<Value> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::schools::south::adapter::postgres::permissions::authorize(
            &mut tx,
            a,
            s,
            "content.comment.visibility",
        )
        .await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        let allowed: bool =
            sqlx::query_scalar("SELECT true WHERE $1::uuid IS NOT NULL AND $2::uuid IS NOT NULL")
                .bind(a.id)
                .bind(s)
                .fetch_one(&mut *tx)
                .await?;
        if !a.is_admin_browser() || !allowed {
            return Err(Error::Forbidden);
        }
        lock_live_post(&mut tx, s, id).await?;
        let current: Value = sqlx::query_scalar("SELECT to_jsonb(c) FROM comments c WHERE school_id=$1 AND id=$2 AND NOT deleted FOR UPDATE")
            .bind(s).bind(id).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        if current["revision"].as_i64() != Some(v.revision) {
            return Err(Error::Conflict);
        }
        let item: Value = sqlx::query_scalar("UPDATE comments SET visibility=$3,revision=revision+1 WHERE school_id=$1 AND id=$2 RETURNING to_jsonb(comments)")
            .bind(s).bind(id).bind(v.visibility.as_str()).fetch_one(&mut *tx).await?;
        crate::audit::south::adapter::postgres::record(
            &mut tx,
            a,
            s,
            "comment.visibility",
            id,
            json!({"from":current["visibility"],"to":v.visibility,"revision":v.revision}),
        )
        .await?;
        tx.commit().await?;
        Ok(item)
    }
    pub async fn delete_comment(&self, a: &Actor, s: Uuid, id: Uuid, revision: i64) -> Result<()> {
        if a.is_admin_browser() {
            a.permission(s, "content.comment.delete")?;
        }
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        if a.is_admin_browser() {
            crate::schools::south::adapter::postgres::permissions::authorize(
                &mut tx,
                a,
                s,
                "content.comment.delete",
            )
            .await?;
        }
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        lock_live_post(&mut tx, s, id).await?;
        let n=sqlx::query("UPDATE comments SET deleted=true,revision=revision+1 WHERE school_id=$1 AND id=$2 AND revision=$3 AND (author_id=$4 OR $5)").bind(s).bind(id).bind(revision).bind(a.id).bind(a.has_permission(s,"content.comment.delete")).execute(&mut *tx).await?.rows_affected();
        if n == 0 {
            return Err(Error::Conflict);
        }
        tx.commit().await?;
        Ok(())
    }
}

impl crate::community::south::port::CommentStore for Repository {
    async fn set_comment_like(
        &self,
        actor: &Actor,
        school: Uuid,
        comment: Uuid,
        liked: bool,
    ) -> Result<crate::community::domain::CommentLikeState> {
        Repository::set_comment_like(self, actor, school, comment, liked).await
    }
    async fn comment_threads(
        &self,
        a: &Actor,
        s: Uuid,
        post: Uuid,
        page: Page,
    ) -> Result<Vec<Value>> {
        Repository::comment_threads(self, a, s, post, page).await
    }
    async fn comment_replies(
        &self,
        a: &Actor,
        s: Uuid,
        root: Uuid,
        page: Page,
    ) -> Result<Vec<Value>> {
        Repository::comment_replies(self, a, s, root, page).await
    }
    async fn comment_context(&self, a: &Actor, s: Uuid, post: Uuid, target: Uuid) -> Result<Value> {
        Repository::comment_context(self, a, s, post, target).await
    }
    async fn comments(&self, a: &Actor, s: Uuid, id: Option<Uuid>, p: Page) -> Result<Vec<Value>> {
        Repository::comments(self, a, s, id, p).await
    }
    async fn comment(&self, a: &Actor, s: Uuid, id: Uuid, v: CommentInput) -> Result<Value> {
        Repository::comment(self, a, s, id, v).await
    }
    async fn comment_visibility(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: crate::community::domain::SetCommentVisibility,
    ) -> Result<Value> {
        Repository::comment_visibility(self, a, s, id, v).await
    }
    async fn delete_comment(&self, a: &Actor, s: Uuid, id: Uuid, revision: i64) -> Result<()> {
        Repository::delete_comment(self, a, s, id, revision).await
    }
}
