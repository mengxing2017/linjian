use super::*;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MetricInput {
    pub event_id: Uuid,
    pub resource_id: Uuid,
    pub event_type: String,
    pub display_cycle: Uuid,
    pub occurred_at: DateTime<Utc>,
    pub channel: Option<String>,
    pub target_version_id: Option<Uuid>,
    pub placement: String,
    pub attempt_id: Option<Uuid>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct OutcomeInput {
    pub event_id: Uuid,
    pub click_id: Uuid,
    pub outcome: String,
    pub occurred_at: DateTime<Utc>,
    pub stage: String,
    pub attempt_id: Uuid,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ReportInput {
    pub partner_id: Option<Uuid>,
    #[serde(default)]
    pub school_ids: Vec<Uuid>,
    pub resource_id: Option<Uuid>,
    pub target_version_id: Option<Uuid>,
    pub cooperation_id: Option<Uuid>,
    pub placement: Option<String>,
    pub channel: Option<String>,
    pub starts_at: DateTime<Utc>,
    pub ends_at: DateTime<Utc>,
}
