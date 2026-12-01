use super::*;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MarketingInput {
    pub revision: i64,
    pub name: String,
    pub ad_unit_id: String,
    pub format: String,
    pub reward_scene: Option<String>,
    pub qualification: String,
    pub active: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MarketingEvent {
    pub event_id: Uuid,
    pub slot_id: Uuid,
    pub event_type: String,
    pub occurred_at: DateTime<Utc>,
}
