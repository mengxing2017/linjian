use crate::business::{Result, require};
use serde::{Deserialize, Serialize};

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Query {
    pub view: Option<String>,
    pub period: Option<String>,
    pub anchor_date: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub granularity: Option<String>,
    pub comparison: Option<String>,
    pub school_ids: Option<String>,
    pub school_status: Option<String>,
}
impl Query {
    pub fn view(&self) -> Result<&str> {
        let view = self.view.as_deref().unwrap_or("overview");
        require(
            matches!(
                view,
                "overview" | "content" | "registration" | "activity" | "schools"
            ),
            "统计模块无效",
        )?;
        Ok(view)
    }
}
