use crate::business::{Actor, Result};
use crate::direct_messages::{domain::Operation, south::port::DirectMessageStore};
use serde_json::Value;

#[derive(Clone)]
pub struct Service<R>(pub R);
impl<R: DirectMessageStore> Service<R> {
    pub async fn execute(&self, actor: &Actor, operation: Operation) -> Result<Value> {
        self.0.execute(actor, operation).await
    }
    pub async fn cleanup(&self) -> Result<()> {
        self.0.cleanup().await
    }
}
