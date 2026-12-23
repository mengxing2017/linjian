use crate::business::Actor;
use crate::business::Result;
use crate::business::require;
use crate::business::text;
use crate::community::domain::{CommentInput, CommentLikeState};
use crate::community::south::port::{CommentStore, ContentPolicy};
use serde_json::Value;
use uuid::Uuid;

impl<R: CommentStore + ContentPolicy> Service<R> {
    pub async fn create_comment(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
        input: CommentInput,
    ) -> Result<Value> {
        let result = self.comment(actor, school, post, input).await?;
        if !actor.is_admin_browser() {
            self.1
                .record(actor.id, Some(school), "comment_create", None, Some(post));
        }
        Ok(result)
    }

    pub async fn comment(&self, a: &Actor, s: Uuid, id: Uuid, v: CommentInput) -> Result<Value> {
        a.authorize(s, "member")?;
        text(&v.content, 1, 2000)?;
        self.0.check_words(s, &v.content).await?;
        self.0.comment(a, s, id, v).await
    }
}

impl<R: CommentStore> Service<R> {
    pub async fn set_comment_like(
        &self,
        actor: &Actor,
        school: Uuid,
        comment: Uuid,
        liked: bool,
    ) -> Result<CommentLikeState> {
        actor.authorize(school, "member")?;
        self.0.set_comment_like(actor, school, comment, liked).await
    }
    pub async fn comment_threads(
        &self,
        a: &Actor,
        s: Uuid,
        post: Uuid,
        page: crate::business::Page,
    ) -> Result<Vec<Value>> {
        a.authorize(s, "member")?;
        self.0.comment_threads(a, s, post, page).await
    }
    pub async fn comment_replies(
        &self,
        a: &Actor,
        s: Uuid,
        root: Uuid,
        page: crate::business::Page,
    ) -> Result<Vec<Value>> {
        a.authorize(s, "member")?;
        self.0.comment_replies(a, s, root, page).await
    }
    pub async fn comment_context(
        &self,
        a: &Actor,
        s: Uuid,
        post: Uuid,
        target: Uuid,
    ) -> Result<Value> {
        a.authorize(s, "member")?;
        self.0.comment_context(a, s, post, target).await
    }
    pub async fn comments(
        &self,
        a: &Actor,
        s: Uuid,
        id: Option<Uuid>,
        p: crate::business::Page,
    ) -> Result<Vec<Value>> {
        if id.is_none() && !a.is_admin_browser() {
            return Err(crate::business::Error::Forbidden);
        }
        if id.is_some() {
            a.authorize(s, "member")?;
        } else {
            a.permission(s, "content.comment.read")?;
        }
        require(
            p.visibility
                .as_deref()
                .is_none_or(|v| matches!(v, "" | "visible" | "hidden")),
            "显示状态无效",
        )?;
        require(
            p.status
                .as_deref()
                .is_none_or(|v| matches!(v, "" | "pending" | "approved" | "rejected")),
            "审核状态无效",
        )?;
        self.0.comments(a, s, id, p).await
    }
    pub async fn comment_visibility(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        mut v: crate::community::domain::SetCommentVisibility,
    ) -> Result<Value> {
        if !a.is_admin_browser() {
            return Err(crate::business::Error::Forbidden);
        }
        a.permission(s, "content.comment.visibility")?;
        require(v.revision > 0, "版本无效")?;
        v.reason = v
            .reason
            .map(|reason| crate::business::text(&reason, 1, 2000))
            .transpose()?;
        self.0.comment_visibility(a, s, id, v).await
    }
    pub async fn comment_detail(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Value> {
        if !actor.is_admin_browser() {
            return Err(crate::business::Error::Forbidden);
        }
        actor.permission(school, "content.comment.read")?;
        self.0.comment_detail(actor, school, id).await
    }
    pub async fn delete_comment(&self, a: &Actor, s: Uuid, id: Uuid, rev: i64) -> Result<()> {
        self.delete_comment_with_reason(a, s, id, rev, None).await
    }
    pub async fn delete_comment_with_reason(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        rev: i64,
        reason: Option<String>,
    ) -> Result<()> {
        a.authorize(s, "member")?;
        require(rev > 0, "版本无效")?;
        let reason = reason
            .map(|reason| crate::business::text(&reason, 1, 2000))
            .transpose()?;
        self.0.delete_comment(a, s, id, rev, reason).await
    }
}

#[derive(Clone)]
pub struct Service<R>(R, crate::statistics::north::local::Activity);

impl<R> Service<R> {
    pub fn new(store: R, activity: crate::statistics::north::local::Activity) -> Self {
        Self(store, activity)
    }
}
