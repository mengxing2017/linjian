use crate::{
    business::{Actor, Result},
    operations::{
        domain::{FeedbackCommand, Media},
        south::port::FeedbackStore,
    },
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: FeedbackStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn execute(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        mut command: FeedbackCommand,
    ) -> Result<Value> {
        match &mut command {
            FeedbackCommand::List(query) => query.validate()?,
            FeedbackCommand::Submit { input, .. } => input.validate()?,
            _ => {}
        }
        self.0.run_feedback(actor, scope, command).await
    }
    pub async fn image(
        &self,
        actor: &Actor,
        school: Uuid,
        case: Uuid,
        media: Uuid,
    ) -> Result<Media> {
        self.0.feedback_image(actor, school, case, media).await
    }
}
