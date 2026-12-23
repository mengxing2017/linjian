use crate::business::Actor;
use crate::business::Decision;
use crate::business::Page;
use crate::business::Result;
use crate::business::require;
use crate::community::south::port::ReviewStore;
use serde_json::Value;
use uuid::Uuid;

impl<R: ReviewStore> Service<R> {
    pub async fn reviews(
        &self,
        a: &Actor,
        s: Uuid,
        page: Page,
    ) -> Result<Vec<crate::community::domain::review::PostReview>> {
        if !a.is_admin_browser() {
            return Err(crate::business::Error::Forbidden);
        }
        a.permission(s, "content.post.read")?;
        self.0.reviews(a, s, page, None).await
    }
    pub async fn review(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
    ) -> Result<crate::community::domain::review::PostReview> {
        if !a.is_admin_browser() {
            return Err(crate::business::Error::Forbidden);
        }
        a.permission(s, "content.post.read")?;
        self.0
            .reviews(a, s, Page::default(), Some(id))
            .await?
            .into_iter()
            .next()
            .ok_or(crate::business::Error::NotFound)
    }
    pub async fn moderate(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: Decision,
        comment: bool,
    ) -> Result<Value> {
        a.permission(
            s,
            if comment {
                "content.comment.review"
            } else {
                "content.post.review"
            },
        )?;
        require(
            ["approved", "rejected", "pending"].contains(&v.decision.as_str()),
            "审核状态无效",
        )?;
        require(v.reason.len() <= 2000, "原因过长")?;
        self.0.moderate(a, s, id, v, comment).await
    }
}

#[derive(Clone)]
pub struct Service<R>(R);

impl<R> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
}
