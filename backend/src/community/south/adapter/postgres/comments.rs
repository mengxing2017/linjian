use super::*;

pub(super) struct CommentDisposition<'a> {
    pub revision: i64,
    pub visibility: Option<crate::community::domain::CommentVisibility>,
    pub reason: Option<&'a str>,
    pub case_id: Option<Uuid>,
    pub disposition_id: Option<Uuid>,
}

pub(super) async fn moderate_comment(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    actor: &Actor,
    school: Uuid,
    id: Uuid,
    input: CommentDisposition<'_>,
) -> Result<Value> {
    let visibility = input.visibility.map(|value| value.as_str());
    let action = if visibility.is_some() {
        "comment.visibility"
    } else {
        "comment.delete"
    };
    let staff = actor.is_admin_browser();
    if staff {
        let permission = if visibility.is_some() {
            "content.comment.visibility"
        } else {
            "content.comment.delete"
        };
        crate::schools::south::adapter::postgres::permissions::authorize(
            tx, actor, school, permission,
        )
        .await?;
    } else if visibility.is_some() || input.case_id.is_some() {
        return Err(Error::Forbidden);
    }
    lock_live_post(tx, school, id).await?;
    let previous: Value = sqlx::query_scalar("SELECT to_jsonb(c) FROM comments c WHERE school_id=$1 AND id=$2 AND ($3 OR author_id=$4) FOR UPDATE")
        .bind(school).bind(id).bind(staff).bind(actor.id).fetch_optional(&mut **tx).await?.ok_or(Error::Conflict)?;
    if previous["revision"].as_i64() != Some(input.revision) || previous["deleted"] == true {
        return Err(Error::Conflict);
    }
    let current: Value = sqlx::query_scalar("UPDATE comments SET visibility=coalesce($3,visibility),deleted=($3::text IS NULL),revision=revision+1 WHERE school_id=$1 AND id=$2 RETURNING to_jsonb(comments)")
        .bind(school).bind(id).bind(visibility).fetch_one(&mut **tx).await?;
    crate::audit::south::adapter::postgres::record(
        tx, actor, school, action, id,
        json!({"from":previous["visibility"],"to":current["visibility"],"previous_deleted":previous["deleted"],
            "deleted":current["deleted"],"previous_revision":input.revision,"revision":current["revision"],
            "reason":input.reason,"case_id":input.case_id,"disposition_id":input.disposition_id}),
    ).await?;
    Ok(current)
}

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
    async fn managed_comments(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Option<Uuid>,
        page: Page,
    ) -> Result<Vec<Value>> {
        let allowed: bool = sqlx::query_scalar("SELECT forum_has_permission($1,$2,'content.comment.read') AND ($3 OR forum_has_permission($1,$2,'content.case.read'))")
            .bind(actor.id).bind(school).bind(page.reported.is_none()).fetch_one(&self.0).await?;
        if !allowed {
            return Err(Error::Forbidden);
        }
        let (limit, offset) = page.fetch_bounds()?;
        let rows: Vec<Value> = sqlx::query_scalar(include_str!("comment_management.sql"))
            .bind(school)
            .bind(actor.id)
            .bind(id)
            .bind(if id.is_some() {
                None
            } else {
                Some(page.deleted.unwrap_or(false))
            })
            .bind(page.post_id)
            .bind(page.author_id)
            .bind(page.reported)
            .bind(page.status)
            .bind(page.visibility)
            .bind(format!("%{}%", page.search.unwrap_or_default()))
            .bind(limit)
            .bind(offset)
            .fetch_all(&self.0)
            .await?;
        Ok(rows
            .into_iter()
            .map(crate::community::domain::post_text::project_reference)
            .map(crate::community::domain::comment_projection::project)
            .collect())
    }

    pub async fn comment_detail(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Value> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(school)
            .await?;
        self.managed_comments(actor, school, Some(id), Page::default())
            .await?
            .into_iter()
            .next()
            .ok_or(Error::NotFound)
    }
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
        self.managed_comments(a, s, None, p).await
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
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        let item = moderate_comment(
            &mut tx,
            a,
            s,
            id,
            CommentDisposition {
                revision: v.revision,
                visibility: Some(v.visibility),
                reason: v.reason.as_deref(),
                case_id: None,
                disposition_id: None,
            },
        )
        .await?;
        tx.commit().await?;
        Ok(item)
    }
    pub async fn delete_comment(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        revision: i64,
        reason: Option<String>,
    ) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        moderate_comment(
            &mut tx,
            a,
            s,
            id,
            CommentDisposition {
                revision,
                visibility: None,
                reason: if a.is_admin_browser() {
                    reason.as_deref()
                } else {
                    None
                },
                case_id: None,
                disposition_id: None,
            },
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}

impl crate::community::south::port::CommentStore for Repository {
    async fn comment_detail(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Value> {
        Repository::comment_detail(self, actor, school, id).await
    }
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
    async fn delete_comment(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        revision: i64,
        reason: Option<String>,
    ) -> Result<()> {
        Repository::delete_comment(self, a, s, id, revision, reason).await
    }
}
