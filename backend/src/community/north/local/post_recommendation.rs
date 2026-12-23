use crate::business::{Actor, Page, Result};
use crate::community::south::port::PostRecommendationStore;
use uuid::Uuid;

impl<R: PostRecommendationStore> Service<R> {
    pub async fn recommendation_preview(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
    ) -> Result<serde_json::Value> {
        a.permission(s, "content.post.read")?;
        self.0.recommendation_preview(a, s, id).await
    }
    pub async fn recommend_post(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        mut input: crate::community::domain::post_recommendation::RecommendPost,
    ) -> Result<(serde_json::Value, bool)> {
        input.validate()?;
        self.0.recommend_post(a, s, id, input).await
    }
    pub async fn recommendations(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        record: Option<Uuid>,
        page: Page,
    ) -> Result<Vec<serde_json::Value>> {
        a.permission(s, "content.post.read")?;
        page.bounds()?;
        self.0.recommendations(a, s, id, record, page).await
    }
}

#[derive(Clone)]
pub struct Service<R>(R);

impl<R> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
}
