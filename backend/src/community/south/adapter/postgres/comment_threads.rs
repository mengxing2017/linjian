use super::*;
use crate::community::domain::comment_projection::project;

impl Repository {
    async fn comment_post_readable(&self, school: Uuid, post: Uuid, actor: &Actor) -> Result<()> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(school)
            .await?;
        let exists: bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.school_id=$1 AND p.id=$2 AND (p.visibility<>'deleted' AND (p.author_id=$3 OR linjian_post_public(p))) AND a.lifecycle_state='active')")
            .bind(school).bind(post).bind(actor.id).fetch_one(&self.0).await?;
        if exists { Ok(()) } else { Err(Error::NotFound) }
    }
    pub async fn comment_threads(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
        page: Page,
    ) -> Result<Vec<Value>> {
        self.comment_post_readable(school, post, actor).await?;
        if self.post_disliked(actor, school, post).await? {
            return Ok(Vec::new());
        }
        let (limit, offset) = page.fetch_bounds()?;
        let rows:Vec<Value>=sqlx::query_scalar("SELECT linjian_comment_thread(r,$3) FROM comments r JOIN posts p ON p.id=r.post_id AND p.school_id=r.school_id JOIN accounts owner ON owner.id=p.author_id WHERE (p.visibility<>'deleted' AND (p.author_id=$3 OR linjian_post_public(p))) AND owner.lifecycle_state='active' AND r.school_id=$1 AND r.post_id=$2 AND r.parent_id IS NULL AND (linjian_comment_readable(r,$3) OR EXISTS(SELECT 1 FROM comments c WHERE c.school_id=r.school_id AND c.post_id=r.post_id AND c.root_id=r.id AND c.id<>r.id AND linjian_comment_readable(c,$3))) ORDER BY r.created_at DESC,r.id DESC LIMIT $4 OFFSET $5")
            .bind(school).bind(post).bind(actor.id).bind(limit).bind(offset).fetch_all(&self.0).await?;
        Ok(rows.into_iter().map(project).collect())
    }
    pub async fn comment_replies(
        &self,
        actor: &Actor,
        school: Uuid,
        root: Uuid,
        page: Page,
    ) -> Result<Vec<Value>> {
        let post:Uuid=sqlx::query_scalar("SELECT r.post_id FROM comments r WHERE r.id=$1 AND r.school_id=$2 AND r.parent_id IS NULL AND r.root_id=r.id AND (linjian_comment_readable(r,$3) OR EXISTS(SELECT 1 FROM comments c WHERE c.school_id=r.school_id AND c.post_id=r.post_id AND c.root_id=r.id AND c.id<>r.id AND linjian_comment_readable(c,$3)))")
            .bind(root).bind(school).bind(actor.id).fetch_optional(&self.0).await?.ok_or(Error::NotFound)?;
        self.comment_post_readable(school, post, actor).await?;
        if self.post_disliked(actor, school, post).await? {
            return Ok(Vec::new());
        }
        let (limit, offset) = page.fetch_bounds()?;
        let rows:Vec<Value>=sqlx::query_scalar("SELECT linjian_comment_document(c,$4) FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id JOIN accounts owner ON owner.id=p.author_id WHERE (p.visibility<>'deleted' AND (p.author_id=$4 OR linjian_post_public(p))) AND owner.lifecycle_state='active' AND c.school_id=$1 AND c.post_id=$2 AND c.root_id=$3 AND c.id<>$3 AND linjian_comment_readable(c,$4) ORDER BY c.created_at,c.id LIMIT $5 OFFSET $6")
            .bind(school).bind(post).bind(root).bind(actor.id).bind(limit).bind(offset).fetch_all(&self.0).await?;
        Ok(rows.into_iter().map(project).collect())
    }
    pub async fn comment_context(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
        target: Uuid,
    ) -> Result<Value> {
        self.comment_post_readable(school, post, actor).await?;
        use crate::community::domain::content_preference::{ContentTarget, hidden};
        if self.post_disliked(actor, school, post).await? {
            return Ok(hidden(school, ContentTarget::Post, post));
        }
        let target_hidden:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM comments c WHERE c.school_id=$1 AND c.post_id=$2 AND c.id=$3 AND linjian_comment_publicly_readable(c,$4) AND linjian_comment_disliked(c.school_id,c.id,$4))")
            .bind(school).bind(post).bind(target).bind(actor.id).fetch_one(&self.0).await?;
        if target_hidden {
            return Ok(hidden(school, ContentTarget::Comment, target));
        }
        // Compute the target's page directly with the same visibility/order predicate as replies.
        let row=sqlx::query("SELECT c.root_id,CASE WHEN c.id=c.root_id THEN 0 ELSE (SELECT count(*) FROM comments prior WHERE prior.school_id=c.school_id AND prior.post_id=c.post_id AND prior.root_id=c.root_id AND prior.id<>c.root_id AND linjian_comment_readable(prior,$4) AND (prior.created_at,prior.id)<(c.created_at,c.id)) END AS prior_count FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id JOIN accounts owner ON owner.id=p.author_id WHERE (p.visibility<>'deleted' AND (p.author_id=$4 OR linjian_post_public(p))) AND owner.lifecycle_state='active' AND c.school_id=$1 AND c.post_id=$2 AND c.id=$3 AND linjian_comment_readable(c,$4)")
            .bind(school).bind(post).bind(target).bind(actor.id).fetch_optional(&self.0).await?.ok_or(Error::NotFound)?;
        let root: Uuid = row.get("root_id");
        let number = row.get::<i64, _>("prior_count") / 30 + 1;
        require(number <= 100_000, "评论定位超出分页范围")?;
        let mut thread:Value=sqlx::query_scalar("SELECT linjian_comment_thread(r,$4) FROM comments r JOIN posts p ON p.id=r.post_id AND p.school_id=r.school_id JOIN accounts owner ON owner.id=p.author_id WHERE (p.visibility<>'deleted' AND (p.author_id=$4 OR linjian_post_public(p))) AND owner.lifecycle_state='active' AND r.school_id=$1 AND r.post_id=$2 AND r.id=$3 AND r.parent_id IS NULL")
            .bind(school).bind(post).bind(root).bind(actor.id).fetch_optional(&self.0).await?.ok_or(Error::NotFound)?;
        if target == root && thread["root"].is_null() {
            return Err(Error::NotFound);
        }
        let mut replies = self
            .comment_replies(
                actor,
                school,
                root,
                Page {
                    page: Some(number),
                    page_size: Some(30),
                    ..Default::default()
                },
            )
            .await?;
        let more = replies.len() > 30;
        replies.truncate(30);
        // A concurrent moderation change must not return a context that silently lacks its target.
        if target != root
            && !replies
                .iter()
                .any(|item| item["id"].as_str() == Some(target.to_string().as_str()))
        {
            return Err(Error::NotFound);
        }
        thread["id"] = target.to_string().into();
        thread["root_id"] = root.to_string().into();
        thread["target_id"] = target.to_string().into();
        thread["replies"] = json!(replies);
        thread["page"] = json!({"number":number,"size":30,"has_more":more});
        Ok(project(thread))
    }
}
