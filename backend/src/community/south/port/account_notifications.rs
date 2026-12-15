use crate::{
    business::{Actor, Result},
    community::domain::account_notifications::{
        AccountNotificationQuery, AccountNotificationSummary,
    },
};
use serde_json::Value;
use uuid::Uuid;
pub trait AccountNotificationStore: Clone + Send + Sync + 'static {
    fn account_notifications(
        &self,
        actor: &Actor,
        query: AccountNotificationQuery,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn account_notification_summary(
        &self,
        actor: &Actor,
    ) -> impl std::future::Future<Output = Result<AccountNotificationSummary>> + Send;
    fn read_account_notification(
        &self,
        actor: &Actor,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
    fn read_all_account_notifications(
        &self,
        actor: &Actor,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
    fn delete_account_notification(
        &self,
        actor: &Actor,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
}

/// Implemented by the transaction adapter; no database type crosses the local API.
pub trait SchoolChangeResultWriter {
    fn record_result(
        &mut self,
        account: Uuid,
        result: crate::community::domain::account_notifications::SchoolChangeResult,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
}
