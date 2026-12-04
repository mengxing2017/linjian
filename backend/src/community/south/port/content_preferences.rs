use crate::{
    business::{Actor, Page, Result},
    community::domain::content_preference::ContentTarget,
};
use serde_json::Value;
use uuid::Uuid;
pub trait ContentPreferenceStore: Clone + Send + Sync + 'static {
    fn content_preference(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn set_content_preference(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        id: Uuid,
        active: bool,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn content_preferences(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        page: Page,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
}
