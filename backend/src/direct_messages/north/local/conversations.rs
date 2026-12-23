use crate::business::{Actor, Result};
use crate::direct_messages::{domain::ConversationsCommand, south::port::ConversationsStore};
use serde_json::Value;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: ConversationsStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn execute(&self, actor: &Actor, command: ConversationsCommand) -> Result<Value> {
        self.0.conversations(actor, command).await
    }
}
