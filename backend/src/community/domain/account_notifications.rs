use crate::business::{Error, Page, Result};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SchoolChangeResult {
    pub version: u8,
    pub request_id: Uuid,
    pub status: String,
    pub reason_code: String,
    pub to_school_id: Uuid,
    pub to_school_name: String,
    pub closed_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AccountNotificationQuery {
    #[serde(rename = "page[number]")]
    pub number: Option<String>,
    #[serde(rename = "page[size]")]
    pub size: Option<String>,
    pub kind: Option<String>,
    pub category: Option<String>,
    #[serde(default)]
    pub verification_results: bool,
}
impl AccountNotificationQuery {
    pub fn page(&self) -> Result<Page> {
        let parse = |value: &Option<String>| {
            value
                .as_ref()
                .map(|v| {
                    v.parse::<i64>()
                        .map_err(|_| Error::Invalid("分页参数不合法".into()))
                })
                .transpose()
        };
        let page = Page {
            page: parse(&self.number)?,
            page_size: parse(&self.size)?,
            ..Default::default()
        };
        page.bounds()?;
        Ok(page)
    }
    pub fn filter(&self) -> Result<Option<&str>> {
        match (self.kind.as_deref(), self.category.as_deref()) {
            (None, None) => Ok(None),
            (None, Some("system")) => Ok(Some("system")),
            (
                Some(
                    kind @ ("comment"
                    | "like"
                    | "follow"
                    | "moderation"
                    | "school_change_result"
                    | "verification_result"),
                ),
                None,
            ) => Ok(Some(kind)),
            _ => Err(Error::Invalid("消息分类无效".into())),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct AccountNotificationSummary {
    pub id: Uuid,
    pub unread_count: i64,
    pub comment: i64,
    pub like: i64,
    pub follow: i64,
    pub system: i64,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn categories_are_not_event_kinds_and_pagination_is_validated() {
        for (kind, category, valid) in [
            (None, None, true),
            (None, Some("system"), true),
            (Some("like"), None, true),
            (Some("school_change_result"), None, true),
            (Some("system"), None, false),
            (Some("like"), Some("system"), false),
            (None, Some("unknown"), false),
        ] {
            let query = AccountNotificationQuery {
                kind: kind.map(String::from),
                category: category.map(String::from),
                ..Default::default()
            };
            assert_eq!(query.filter().is_ok(), valid);
        }
        for size in ["0", "101", "bad"] {
            assert!(
                AccountNotificationQuery {
                    size: Some(size.into()),
                    ..Default::default()
                }
                .page()
                .is_err()
            );
        }
    }
}

#[cfg(test)]
mod contract_tests {
    use super::*;
    use serde_json::Value;
    #[test]
    fn public_result_and_summary_match_shared_jsonapi_fixtures() {
        let notices: Value = serde_json::from_str(include_str!(
            "../../../../api-contract/fixtures/account-notifications.json"
        ))
        .unwrap();
        let payload = &notices["data"][0]["attributes"]["payload"];
        let result: SchoolChangeResult = serde_json::from_value(payload.clone()).unwrap();
        let serialized = serde_json::to_value(result).unwrap();
        for key in [
            "version",
            "request_id",
            "status",
            "reason_code",
            "to_school_id",
            "to_school_name",
        ] {
            assert_eq!(serialized[key], payload[key]);
        }
        let summary: Value = serde_json::from_str(include_str!(
            "../../../../api-contract/fixtures/account-notification-summary.json"
        ))
        .unwrap();
        let id = summary["data"]["id"].as_str().unwrap().parse().unwrap();
        let mut expected = summary["data"]["attributes"].clone();
        expected["id"] = summary["data"]["id"].clone();
        assert_eq!(
            serde_json::to_value(AccountNotificationSummary {
                id,
                unread_count: 1,
                comment: 0,
                like: 0,
                follow: 0,
                system: 1
            })
            .unwrap(),
            expected
        );
    }
}
