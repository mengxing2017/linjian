use super::{CustomerInput, FeedbackInput, Query, ResourceInput};
use uuid::Uuid;

pub enum ResourceCommand {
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
}

pub enum CustomerCommand {
    Read,
    Save(CustomerInput),
}

pub enum FeedbackCommand {
    List(Query),
    Get(Uuid),
    Delete {
        id: Uuid,
        revision: i64,
    },
    Submit {
        input: FeedbackInput,
        ip: Option<String>,
    },
}
