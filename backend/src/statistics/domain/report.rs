use super::{Change, Comparison, Coverage, Metrics, Window};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
pub struct Bucket {
    #[serde(flatten)]
    pub window: Window,
    pub metrics: Metrics,
    pub coverage: Coverage,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct SchoolRow {
    pub id: Uuid,
    pub name: String,
    pub status: String,
    pub metrics: Metrics,
    pub coverage: Coverage,
    pub changes: BTreeMap<String, Change>,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Report {
    pub view: String,
    pub school_count: usize,
    pub id: Uuid,
    pub school_id: Option<Uuid>,
    pub school_ids: Vec<Uuid>,
    pub school_names: Vec<String>,
    pub full_site: bool,
    pub timezone: String,
    pub period: String,
    pub granularity: String,
    pub window: Window,
    pub as_of: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub definition_version: i32,
    pub summary: Metrics,
    pub coverage: Coverage,
    pub buckets: Vec<Bucket>,
    pub comparisons: Vec<Comparison>,
    pub current_state: serde_json::Value,
    pub registration_groups: serde_json::Value,
    pub schools: Vec<SchoolRow>,
}
#[cfg(test)]
mod serialization_tests {
    use super::*;
    #[test]
    fn shared_fixtures_roundtrip() {
        for (source, kind) in [
            (
                include_str!("../../../../api-contract/fixtures/school-statistics.json"),
                "school-statistics",
            ),
            (
                include_str!("../../../../api-contract/fixtures/platform-statistics.json"),
                "platform-statistics",
            ),
            (
                include_str!("../../../../api-contract/fixtures/statistics-unavailable.json"),
                "school-statistics",
            ),
        ] {
            let doc: serde_json::Value = serde_json::from_str(source).unwrap();
            let mut attributes = doc["data"]["attributes"].clone();
            attributes["id"] = doc["data"]["id"].clone();
            let r: Report = serde_json::from_value(attributes.clone()).unwrap();
            assert_eq!(serde_json::to_value(r).unwrap(), attributes);
            assert_eq!(doc["data"]["type"], kind);
        }
    }
}
