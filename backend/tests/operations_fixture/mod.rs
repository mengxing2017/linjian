use linjian_api::{
    business::{Actor, Result},
    operations::domain::*,
};
use serde_json::Value;
use uuid::Uuid;
pub enum Command {
    HomeEntries(home_entries::Command),
    HomePopups(home_popups::Command),
    Services(linjian_api::operations::domain::services::ServiceCommand),
    PostOptions {
        page: linjian_api::business::Page,
        context: String,
    },
    List {
        kind: String,
        q: Query,
    },
    Get {
        kind: String,
        id: Uuid,
    },
    Save {
        kind: String,
        id: Option<Uuid>,
        input: ResourceInput,
    },
    Delete {
        kind: String,
        id: Uuid,
        revision: i64,
    },
    Customer,
    SaveCustomer(CustomerInput),
    FeedbackList(Query),
    FeedbackGet(Uuid),
    FeedbackDelete {
        id: Uuid,
        revision: i64,
    },
    Submit {
        input: FeedbackInput,
        ip: Option<String>,
    },
    Display,
}
#[derive(Clone)]
pub enum MediaRequest {
    HomeEntry {
        id: Uuid,
        revision: i64,
    },
    Service {
        id: Uuid,
        asset: Uuid,
        version: Option<Uuid>,
        channel: Option<String>,
    },
    Customer(String),
}

use linjian_api::operations::{north::local, south::adapter::postgres::Repository};

pub struct Service(pub Repository);
impl Service {
    pub fn execute<'a>(
        &self,
        a: &'a Actor,
        s: Option<Uuid>,
        command: Command,
    ) -> impl Future<Output = Result<Value>> + use<'a> {
        let store = self.0.clone();
        async move {
            match command {
                Command::HomeEntries(command) => {
                    local::home_entries::Service::new(store)
                        .execute(a, s, command)
                        .await
                }
                Command::PostOptions { page, context } => {
                    local::home_entries::Service::new(store)
                        .post_options(a, s, page, context)
                        .await
                }
                Command::HomePopups(command) => {
                    local::home_popups::Service::new(store)
                        .execute(a, s, command)
                        .await
                }
                Command::Services(command) => {
                    local::services::Service::new(store)
                        .execute(a, s, command)
                        .await
                }
                Command::List { kind, q } => {
                    local::resources::Service::new(store)
                        .execute(a, s, ResourceCommand::List { kind, q })
                        .await
                }
                Command::Get { kind, id } => {
                    local::resources::Service::new(store)
                        .execute(a, s, ResourceCommand::Get { kind, id })
                        .await
                }
                Command::Save { kind, id, input } => {
                    local::resources::Service::new(store)
                        .execute(a, s, ResourceCommand::Save { kind, id, input })
                        .await
                }
                Command::Delete { kind, id, revision } => {
                    local::resources::Service::new(store)
                        .execute(a, s, ResourceCommand::Delete { kind, id, revision })
                        .await
                }
                Command::Customer => {
                    local::customer_contact::Service::new(store)
                        .execute(a, s, CustomerCommand::Read)
                        .await
                }
                Command::SaveCustomer(input) => {
                    local::customer_contact::Service::new(store)
                        .execute(a, s, CustomerCommand::Save(input))
                        .await
                }
                Command::FeedbackList(query) => {
                    local::feedback::Service::new(store)
                        .execute(a, s, FeedbackCommand::List(query))
                        .await
                }
                Command::FeedbackGet(id) => {
                    local::feedback::Service::new(store)
                        .execute(a, s, FeedbackCommand::Get(id))
                        .await
                }
                Command::FeedbackDelete { id, revision } => {
                    local::feedback::Service::new(store)
                        .execute(a, s, FeedbackCommand::Delete { id, revision })
                        .await
                }
                Command::Submit { input, ip } => {
                    local::feedback::Service::new(store)
                        .execute(a, s, FeedbackCommand::Submit { input, ip })
                        .await
                }
                Command::Display => local::display::Service::new(store).read(a, s).await,
            }
        }
    }
    pub fn download<'a>(
        &self,
        actor: &'a Actor,
        school: Uuid,
        request: MediaRequest,
    ) -> impl Future<Output = Result<Media>> + use<'a> {
        let store = self.0.clone();
        async move {
            match request {
                MediaRequest::HomeEntry { id, revision } => {
                    local::home_entries::Service::new(store)
                        .image(actor, school, id, revision)
                        .await
                }
                MediaRequest::Service {
                    id,
                    asset,
                    version,
                    channel,
                } => {
                    local::services::Service::new(store)
                        .image(actor, school, id, asset, version, channel)
                        .await
                }
                MediaRequest::Customer(kind) => {
                    local::customer_contact::Service::new(store)
                        .image(actor, school, kind)
                        .await
                }
            }
        }
    }
}
