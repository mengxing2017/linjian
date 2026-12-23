use crate::business::{Actor, Result};
use crate::direct_messages::{domain::ModeratorAccessCommand, south::port::ModeratorAccessStore};
use serde_json::Value;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: ModeratorAccessStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn execute(&self, actor: &Actor, command: ModeratorAccessCommand) -> Result<Value> {
        self.0.moderator_access(actor, command).await
    }
}
