use crate::{
    business::{Actor, Result},
    operations::{
        domain::{Media, ResourceCommand},
        south::port::ResourceStore,
    },
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: ResourceStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn execute(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        mut command: ResourceCommand,
    ) -> Result<Value> {
        match &mut command {
            ResourceCommand::List { q, .. } => q.validate()?,
            ResourceCommand::Save { kind, input, .. } => input.validate(kind)?,
            _ => {}
        }
        self.0.run_resources(actor, scope, command).await
    }
    pub async fn image(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Media> {
        self.0.resources_image(actor, school, id).await
    }
}
