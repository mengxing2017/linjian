use crate::business::{Actor, Result};
use crate::direct_messages::{domain::ReportsCommand, south::port::ReportsStore};
use serde_json::Value;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: ReportsStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn execute(&self, actor: &Actor, command: ReportsCommand) -> Result<Value> {
        self.0.reports(actor, command).await
    }
}
