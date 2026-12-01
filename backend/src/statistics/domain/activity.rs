use crate::business::{Result, require};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ActivityInput {
    pub event_id: Uuid,
    pub kind: String,
    pub school_id: Uuid,
    pub post_id: Option<Uuid>,
}
impl ActivityInput {
    pub fn validate(&self) -> Result<()> {
        require(
            matches!(self.kind.as_str(), "feed_open" | "post_open"),
            "活跃行为类型无效",
        )?;
        require(
            (self.kind == "post_open") == self.post_id.is_some(),
            "访问目标无效",
        )
    }
}
#[derive(Clone)]
pub struct ActivityEvent {
    pub post_id: Option<Uuid>,
    pub event_id: Uuid,
    pub account_id: Uuid,
    pub school_id: Option<Uuid>,
    pub kind: String,
    pub occurred_at: DateTime<Utc>,
}
