use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BindingInput {
    pub route_id: String,
    pub active: bool,
}
#[derive(Serialize)]
pub struct SchoolRoute {
    pub id: Uuid,
    pub route_id: String,
    pub active: bool,
    pub revision: i64,
    pub checked_at: Option<chrono::DateTime<chrono::Utc>>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}
#[derive(Serialize)]
pub struct SchoolRouteSettings {
    pub binding: Option<SchoolRoute>,
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub backlog: std::collections::BTreeMap<String, i64>,
}
