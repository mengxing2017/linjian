use crate::business::{Actor, Result};
use crate::direct_messages::domain::Operation;
use serde_json::Value;

pub trait DirectMessageStore: Clone + Send + Sync {
    fn execute(
        &self,
        actor: &Actor,
        operation: Operation,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn cleanup(&self) -> impl std::future::Future<Output = Result<()>> + Send;
}
