use crate::business::Actor;
use crate::business::Page;
use crate::business::Result;
use crate::community::south::port::NotificationStore;
use serde_json::Value;
use uuid::Uuid;

impl<R: NotificationStore> Service<R> {
    pub async fn notifications(&self, a: &Actor, s: Uuid, page: Page) -> Result<Vec<Value>> {
        a.authorize(s, "member")?;
        let kind = crate::community::domain::notification_query::NotificationKind::parse(
            page.kind.as_deref(),
        )?;
        self.0.notifications(a, s, page, kind).await
    }
    pub async fn notification_summary(
        &self,
        actor: &Actor,
        school: Uuid,
    ) -> Result<crate::community::domain::notification_summary::NotificationSummary> {
        actor.authorize(school, "member")?;
        self.0.notification_summary(actor, school).await
    }
    pub async fn read(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<()> {
        a.authorize(s, "member")?;
        self.0.read(a, s, id).await
    }
}

#[derive(Clone)]
pub struct Service<R>(R);

impl<R> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
}
