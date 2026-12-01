use crate::business::Actor;
use crate::business::Decision;
use crate::business::Page;
use crate::business::Result;
use serde_json::Value;
use uuid::Uuid;

pub trait ReviewStore: Clone + Send + Sync + 'static {
    fn reviews(
        &self,
        a: &Actor,
        s: Uuid,
        page: Page,
        id: Option<Uuid>,
    ) -> impl std::future::Future<Output = Result<Vec<crate::community::domain::review::PostReview>>>
    + Send;
    fn moderate(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: Decision,
        comment: bool,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
}
