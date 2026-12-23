use crate::business::{Actor, Result};
use crate::direct_messages::{domain::SettingsCommand, south::port::SettingsStore};
use serde_json::Value;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: SettingsStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn execute(&self, actor: &Actor, command: SettingsCommand) -> Result<Value> {
        self.0.settings(actor, command).await
    }
}
