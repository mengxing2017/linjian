use crate::{
    business::{Actor, Result},
    operations::domain::*,
};
use serde_json::Value;
use uuid::Uuid;

pub trait HomeEntryStore: Clone + Send + Sync + 'static {
    fn run_home_entries(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        command: home_entries::Command,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn home_entries_image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        revision: i64,
    ) -> impl Future<Output = Result<Media>> + Send;
    fn post_options(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        page: crate::business::Page,
        context: String,
    ) -> impl Future<Output = Result<Value>> + Send;
}

pub trait HomePopupStore: Clone + Send + Sync + 'static {
    fn run_home_popups(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        command: home_popups::Command,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn home_popups_image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        revision: i64,
    ) -> impl Future<Output = Result<Media>> + Send;
}

pub trait ServiceCatalogStore: Clone + Send + Sync + 'static {
    fn run_services(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        command: services::ServiceCommand,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn services_image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        asset: Uuid,
        version: Option<Uuid>,
        channel: Option<String>,
    ) -> impl Future<Output = Result<Media>> + Send;
}

pub trait ResourceStore: Clone + Send + Sync + 'static {
    fn run_resources(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        command: ResourceCommand,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn resources_image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> impl Future<Output = Result<Media>> + Send;
}

pub trait CustomerContactStore: Clone + Send + Sync + 'static {
    fn run_customer_contact(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        command: CustomerCommand,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn customer_contact_image(
        &self,
        actor: &Actor,
        school: Uuid,
        kind: String,
    ) -> impl Future<Output = Result<Media>> + Send;
}

pub trait FeedbackStore: Clone + Send + Sync + 'static {
    fn run_feedback(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
        command: FeedbackCommand,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn feedback_image(
        &self,
        actor: &Actor,
        school: Uuid,
        case: Uuid,
        media: Uuid,
    ) -> impl Future<Output = Result<Media>> + Send;
}

pub trait DisplayStore: Clone + Send + Sync + 'static {
    fn display(
        &self,
        actor: &Actor,
        scope: Option<Uuid>,
    ) -> impl Future<Output = Result<Value>> + Send;
}
