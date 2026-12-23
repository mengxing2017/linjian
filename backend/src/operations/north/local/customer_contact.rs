use crate::{
    business::{Actor, Result},
    operations::{
        domain::{CustomerCommand, Media},
        south::port::CustomerContactStore,
    },
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: CustomerContactStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn execute(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        mut command: CustomerCommand,
    ) -> Result<Value> {
        if let CustomerCommand::Save(input) = &mut command {
            input.validate()?;
        }
        self.0.run_customer_contact(actor, scope, command).await
    }
    pub async fn image(&self, actor: &Actor, school: Uuid, kind: String) -> Result<Media> {
        self.0.customer_contact_image(actor, school, kind).await
    }
}
