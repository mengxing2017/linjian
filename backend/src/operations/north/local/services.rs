use crate::{
    business::{Actor, Result},
    operations::{domain::Media, domain::services, south::port::ServiceCatalogStore},
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: ServiceCatalogStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn execute(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        command: services::ServiceCommand,
    ) -> Result<Value> {
        command.validate()?;
        let _report_permit = if matches!(
            &command,
            services::ServiceCommand::Report(_) | services::ServiceCommand::ReadReport { .. }
        ) {
            Some(crate::resources::reports().enter()?)
        } else {
            None
        };
        self.0.run_services(actor, scope, command).await
    }
    pub async fn image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        asset: Uuid,
        version: Option<Uuid>,
        channel: Option<String>,
    ) -> Result<Media> {
        self.0
            .services_image(actor, school, id, asset, version, channel)
            .await
    }
}
