use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
pub struct Window {
    pub key: String,
    pub start_at: DateTime<Utc>,
    pub end_at: DateTime<Utc>,
    pub actual_end_at: DateTime<Utc>,
    pub state: String,
}
