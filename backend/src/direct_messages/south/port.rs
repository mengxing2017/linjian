use crate::business::{Actor, Result};
use crate::direct_messages::domain::*;
use serde_json::Value;

pub trait RetentionStore: Clone + Send + Sync {
    fn cleanup(&self) -> impl Future<Output = Result<()>> + Send;
}

pub trait ConversationsStore: Clone + Send + Sync {
    fn conversations(
        &self,
        actor: &Actor,
        command: ConversationsCommand,
    ) -> impl Future<Output = Result<Value>> + Send;
}

pub trait RelationshipsStore: Clone + Send + Sync {
    fn relationships(
        &self,
        actor: &Actor,
        command: RelationshipsCommand,
    ) -> impl Future<Output = Result<Value>> + Send;
}

pub trait ReportsStore: Clone + Send + Sync {
    fn reports(
        &self,
        actor: &Actor,
        command: ReportsCommand,
    ) -> impl Future<Output = Result<Value>> + Send;
}

pub trait SettingsStore: Clone + Send + Sync {
    fn settings(
        &self,
        actor: &Actor,
        command: SettingsCommand,
    ) -> impl Future<Output = Result<Value>> + Send;
}

pub trait ModeratorAccessStore: Clone + Send + Sync {
    fn moderator_access(
        &self,
        actor: &Actor,
        command: ModeratorAccessCommand,
    ) -> impl Future<Output = Result<Value>> + Send;
}
