use crate::business::Actor;
use crate::business::Page;
use crate::business::Result;
use serde_json::Value;
use uuid::Uuid;

pub trait NotificationStore: Clone + Send + Sync + 'static {
    fn notifications(
        &self,
        a: &Actor,
        s: Uuid,
        page: Page,
        kind: Option<crate::community::domain::notification_query::NotificationKind>,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn notification_summary(
        &self,
        actor: &Actor,
        school: Uuid,
    ) -> impl std::future::Future<
        Output = Result<crate::community::domain::notification_summary::NotificationSummary>,
    > + Send;
    fn read(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
}
