use crate::business::Actor;
use crate::business::Page;
use crate::business::Result;
use serde_json::Value;
use uuid::Uuid;

pub trait PostRecommendationStore: Clone + Send + Sync + 'static {
    fn recommendation_preview(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn recommend_post(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        input: crate::community::domain::post_recommendation::RecommendPost,
    ) -> impl std::future::Future<Output = Result<(Value, bool)>> + Send;
    fn recommendations(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        record: Option<Uuid>,
        page: Page,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
}
