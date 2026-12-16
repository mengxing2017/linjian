use crate::{
    business::{Actor, Result},
    operations::{
        domain::Media,
        south::port::{Command, MediaRequest, Store},
    },
};
use serde_json::Value;
use uuid::Uuid;
#[derive(Clone)]
pub struct Service<R: Store>(pub R);
impl<R: Store> Service<R> {
    pub async fn download(&self, a: &Actor, s: Uuid, request: MediaRequest) -> Result<Media> {
        self.0.download(a, s, request).await
    }
    pub async fn execute(&self, a: &Actor, s: Option<Uuid>, mut c: Command) -> Result<Value> {
        match &mut c {
            Command::HomeEntries(crate::operations::domain::home_entries::Command::Publish(
                config,
            )) => config.validate()?,
            Command::HomeEntries(crate::operations::domain::home_entries::Command::Preview(
                preview,
            )) => preview.config.validate()?,
            Command::Services(command) => command.validate()?,
            Command::HomePopups(crate::operations::domain::home_popups::Command::Draft(
                _,
                draft,
            )) => draft.configuration.validate()?,
            Command::HomePopups(crate::operations::domain::home_popups::Command::List(query)) => {
                query.validate()?
            }
            Command::List { q, .. } | Command::FeedbackList(q) => q.validate()?,
            Command::Save { kind, input, .. } => input.validate(kind)?,
            Command::SaveCustomer(v) => v.validate()?,
            Command::Submit { input, .. } => input.validate()?,
            _ => {}
        }
        let _report_permit = if matches!(
            &c,
            Command::Services(
                crate::operations::domain::services::ServiceCommand::Report(_)
                    | crate::operations::domain::services::ServiceCommand::ReadReport { .. }
            )
        ) {
            Some(crate::resources::reports().enter()?)
        } else {
            None
        };
        self.0.execute(a, s, c).await
    }
}
