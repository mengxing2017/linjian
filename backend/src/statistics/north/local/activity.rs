use crate::{
    business::{Actor, Error, Result},
    statistics::{
        domain::{ActivityEvent, ActivityInput},
        south::port::{ActivityRecorder, ActivityStore},
    },
};
use std::sync::Arc;
use uuid::Uuid;
#[derive(Clone)]
pub struct Activity(Arc<dyn ActivityRecorder + Send + Sync>);
impl Activity {
    pub fn new(recorder: impl ActivityRecorder + Send + Sync + 'static) -> Self {
        Self(Arc::new(recorder))
    }

    pub fn record(
        &self,
        account: Uuid,
        school: Option<Uuid>,
        kind: &str,
        event: Option<Uuid>,
        post: Option<Uuid>,
    ) {
        self.0.record(ActivityEvent {
            post_id: post,
            event_id: event.unwrap_or_else(Uuid::new_v4),
            account_id: account,
            school_id: school,
            kind: kind.into(),
            occurred_at: chrono::Utc::now(),
        });
    }
}

#[derive(Clone)]
pub struct Service<R>(R, Activity);
impl<R: ActivityStore> Service<R> {
    pub fn new(store: R, activity: Activity) -> Self {
        Self(store, activity)
    }
    pub async fn validate_activity(&self, actor: &Actor, input: &ActivityInput) -> Result<()> {
        self.0.validate_activity(actor, input).await
    }
    pub async fn submit_activity(&self, a: &Actor, v: &ActivityInput) -> Result<()> {
        if a.is_admin_browser() {
            return Err(Error::Forbidden);
        }
        v.validate()?;
        self.validate_activity(a, v).await?;
        self.1.record(
            a.id,
            Some(v.school_id),
            &v.kind,
            Some(v.event_id),
            v.post_id,
        );
        Ok(())
    }
}
