use crate::{
    business::{Actor, Result},
    operations::{domain::Media, domain::home_popups, south::port::HomePopupStore},
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: HomePopupStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn execute(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        mut command: home_popups::Command,
    ) -> Result<Value> {
        match &mut command {
            home_popups::Command::Draft(_, draft) => draft.configuration.validate()?,
            home_popups::Command::List(query) => query.validate()?,
            _ => {}
        }
        self.0.run_home_popups(actor, scope, command).await
    }
    pub async fn image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        revision: i64,
    ) -> Result<Media> {
        self.0.home_popups_image(actor, school, id, revision).await
    }
}
