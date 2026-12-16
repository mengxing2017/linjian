use crate::{
    business::{Actor, Result},
    operations::domain::*,
};
use serde_json::Value;
use uuid::Uuid;
pub enum Command {
    HomeEntries(home_entries::Command),
    HomePopups(home_popups::Command),
    Services(crate::operations::domain::services::ServiceCommand),
    PostOptions {
        page: crate::business::Page,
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
    HomePopup {
        id: Uuid,
        revision: i64,
    },
    HomeEntry {
        id: Uuid,
        revision: i64,
    },
    Published(Uuid),
    Service {
        id: Uuid,
        asset: Uuid,
        version: Option<Uuid>,
        channel: Option<String>,
    },
    Customer(String),
    Resource(Uuid),
    Feedback {
        case: Uuid,
        media: Uuid,
    },
}
pub trait Store: Clone + Send + Sync + 'static {
    fn download(
        &self,
        a: &Actor,
        s: Uuid,
        request: MediaRequest,
    ) -> impl Future<Output = Result<Media>> + Send;
    fn execute(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        c: Command,
    ) -> impl Future<Output = Result<Value>> + Send;
}
