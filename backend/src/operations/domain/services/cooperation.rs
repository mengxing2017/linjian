use super::*;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PartnerInput {
    pub revision: i64,
    pub name: String,
    pub contact: String,
    pub active: bool,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CooperationInput {
    #[serde(default)]
    pub school_ids: Vec<Uuid>,
    pub revision: i64,
    pub partner_id: Uuid,
    pub name: String,
    pub model: String,
    pub disclosure: String,
    pub channel_code: String,
    pub active: bool,
    pub starts_at: Option<DateTime<Utc>>,
    pub ends_at: Option<DateTime<Utc>>,
}
