use crate::{
    business::{Actor, Page, Result},
    outbox::{domain::ReplayInput, south::port::AdminStore},
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: AdminStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn terminate(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        input: ReplayInput,
    ) -> Result<()> {
        self.0.terminate(actor, school, id, &input.reason).await
    }
    pub async fn list(&self, actor: &Actor, school: Uuid, page: Page) -> Result<Vec<Value>> {
        self.0.list(actor, school, page).await
    }
    pub async fn detail(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Value> {
        self.0.detail(actor, school, id).await
    }
    pub async fn replay(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        input: ReplayInput,
    ) -> Result<()> {
        self.0.replay(actor, school, id, input).await
    }
}
