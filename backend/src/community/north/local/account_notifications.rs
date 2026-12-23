use crate::{
    business::{Actor, Result},
    community::{
        domain::account_notifications::{
            AccountNotificationQuery, AccountNotificationSummary, SchoolChangeResult,
        },
        south::port::AccountNotificationStore,
    },
};
use serde_json::Value;
use uuid::Uuid;

/// Public local contract: only an allowlisted result snapshot crosses contexts.
/// The caller's transaction owns both the terminal transition and this insert.
pub async fn record_school_change_result<
    W: crate::community::south::port::SchoolChangeResultWriter,
>(
    writer: &mut W,
    account: Uuid,
    result: SchoolChangeResult,
) -> Result<()> {
    writer.record_result(account, result).await
}
impl<R: AccountNotificationStore> Service<R> {
    pub async fn account_notifications(
        &self,
        actor: &Actor,
        query: AccountNotificationQuery,
    ) -> Result<Vec<Value>> {
        query.filter()?;
        query.page()?;
        self.0.account_notifications(actor, query).await
    }
    pub async fn account_notification_summary(
        &self,
        actor: &Actor,
    ) -> Result<AccountNotificationSummary> {
        self.0.account_notification_summary(actor).await
    }
    pub async fn read_account_notification(&self, actor: &Actor, id: Uuid) -> Result<()> {
        self.0.read_account_notification(actor, id).await
    }
    pub async fn read_all_account_notifications(&self, actor: &Actor) -> Result<()> {
        self.0.read_all_account_notifications(actor).await
    }
    pub async fn delete_account_notification(&self, actor: &Actor, id: Uuid) -> Result<()> {
        self.0.delete_account_notification(actor, id).await
    }
}

#[derive(Clone)]
pub struct Service<R>(R);

impl<R> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
}
