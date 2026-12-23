use crate::{
    business::{Actor, Result},
    operations::{domain::Media, domain::home_entries, south::port::HomeEntryStore},
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: HomeEntryStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn execute(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        mut command: home_entries::Command,
    ) -> Result<Value> {
        match &mut command {
            home_entries::Command::Publish(config) => config.validate()?,
            home_entries::Command::Preview(preview) => preview.config.validate()?,
            _ => {}
        }
        self.0.run_home_entries(actor, scope, command).await
    }
    pub async fn image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        revision: i64,
    ) -> Result<Media> {
        self.0.home_entries_image(actor, school, id, revision).await
    }
    pub async fn post_options(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        page: crate::business::Page,
        context: String,
    ) -> Result<Value> {
        self.0.post_options(actor, scope, page, context).await
    }
}
