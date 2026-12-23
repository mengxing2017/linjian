use crate::{
    business::{Actor, Page, Result},
    community::{domain::content_preference::ContentTarget, south::port::ContentPreferenceStore},
};
use serde_json::Value;
use uuid::Uuid;
impl<R: ContentPreferenceStore> Service<R> {
    pub async fn content_preference(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        id: Uuid,
    ) -> Result<Value> {
        actor.authorize(school, "member")?;
        self.0.content_preference(actor, school, target, id).await
    }
    pub async fn set_content_preference(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        id: Uuid,
        active: bool,
    ) -> Result<Value> {
        actor.authorize(school, "member")?;
        self.0
            .set_content_preference(actor, school, target, id, active)
            .await
    }
    pub async fn content_preferences(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        page: Page,
    ) -> Result<Vec<Value>> {
        actor.authorize(school, "member")?;
        self.0
            .content_preferences(actor, school, target, page)
            .await
    }
}

#[derive(Clone)]
pub struct Service<R>(R);

impl<R> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
}
