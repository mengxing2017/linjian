use crate::business::{Actor, Result};
use crate::direct_messages::{domain::RelationshipsCommand, south::port::RelationshipsStore};
use serde_json::Value;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: RelationshipsStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn execute(&self, actor: &Actor, command: RelationshipsCommand) -> Result<Value> {
        self.0.relationships(actor, command).await
    }
}
