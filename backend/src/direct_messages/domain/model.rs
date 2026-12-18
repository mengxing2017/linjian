use crate::business::{Error, Result, require};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const OFFICIAL: Uuid = Uuid::from_u128(0x00000000000040008000000000000001);

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MessageView {
    pub id: Uuid,
    pub conversation_id: Uuid,
    pub seq: i64,
    pub sender_principal_id: Uuid,
    pub text: Option<String>,
    pub client_message_id: Uuid,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub operator_account_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replayed: Option<bool>,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SendText {
    pub text: String,
    pub client_message_id: Uuid,
}
impl SendText {
    pub fn normalize(mut self) -> Result<Self> {
        self.text = self.text.replace("\r\n", "\n").trim().to_owned();
        if self.text.is_empty()
            || self.text.chars().count() > 1000
            || self.text.len() > 8192
            || self
                .text
                .chars()
                .any(|character| character.is_control() && character != '\n' && character != '\t')
        {
            return Err(Error::DirectMessage("invalid_text"));
        }
        Ok(self)
    }
}
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Query {
    #[serde(rename = "page[before_seq]")]
    pub before: Option<i64>,
    #[serde(rename = "page[after_seq]")]
    pub after: Option<i64>,
    #[serde(rename = "page[after]")]
    pub cursor: Option<String>,
    #[serde(rename = "filter[kind]")]
    pub kind: Option<String>,
    pub search: Option<String>,
    pub unanswered: Option<bool>,
}
impl Query {
    pub fn validate(&self) -> Result<()> {
        require(
            !(self.before.is_some() && self.after.is_some()),
            "前后游标不能同时提供",
        )?;
        require(
            self.before.is_none_or(|seq| seq > 0) && self.after.is_none_or(|seq| seq >= 0),
            "消息序号无效",
        )?;
        require(
            self.search
                .as_ref()
                .is_none_or(|search| search.chars().count() <= 100),
            "搜索内容过长",
        )
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreatePeer {
    pub target_account_id: Uuid,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MarkRead {
    pub through_seq: i64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Preferences {
    pub muted: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Report {
    pub message_id: Uuid,
    pub reason: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OfficialStart {
    pub target_account_id: Uuid,
    pub contact_reason: String,
    pub internal_basis: String,
    pub text: String,
    pub client_message_id: Uuid,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Agent {
    pub can_contact: bool,
    pub can_review: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Resolution {
    pub resolution: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SettingsChange {
    pub enabled: bool,
    pub revision: i64,
    pub include_prior_history: Option<bool>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ModeratorGrant {
    pub can_view: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ModerationQuery {
    pub school_id: Option<Uuid>,
    pub account_id: Option<Uuid>,
    pub participant_keyword: Option<String>,
    pub kind: Option<String>,
    pub updated_from: Option<chrono::DateTime<chrono::Utc>>,
    pub updated_to: Option<chrono::DateTime<chrono::Utc>>,
    #[serde(rename = "page[after]")]
    pub cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ModeratorListQuery {
    pub search: Option<String>,
    #[serde(rename = "filter[status]")]
    pub status: Option<String>,
    #[serde(rename = "page[after]")]
    pub cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ModerationView {
    pub reason: Option<String>,
    pub review_id: Option<Uuid>,
    pub before_seq: Option<i64>,
}

pub enum Operation {
    Relationships(Uuid, Query),
    Relationship(Uuid, Uuid),
    Create(Uuid),
    List(Query),
    Messages(Uuid, Query),
    Send(Uuid, SendText),
    Read(Uuid, i64),
    Preferences(Uuid, bool),
    Summary,
    Block(Uuid, Uuid, bool),
    Report(Report),
    OfficialList(Query),
    OfficialStart(OfficialStart),
    OfficialMessages(Uuid, Query),
    OfficialSend(Uuid, SendText),
    OfficialRead(Uuid, i64),
    GetAgent(Uuid),
    SetAgent(Uuid, Agent),
    Reports,
    Evidence(Uuid),
    Resolve(Uuid, String),
    Availability,
    Settings,
    ChangeSettings(SettingsChange),
    Moderators(ModeratorListQuery),
    Moderator(Uuid),
    SetModerator(Uuid, ModeratorGrant),
    ModerationList(Option<Uuid>, ModerationQuery),
    ModerationView(Option<Uuid>, Uuid, ModerationView),
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn message_fixture_round_trips_without_private_operator_fields() {
        let document: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../api-contract/fixtures/direct-message.json"
        ))
        .unwrap();
        let mut value = document["data"]["attributes"].clone();
        value["id"] = document["data"]["id"].clone();
        let message: MessageView = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(serde_json::to_value(message).unwrap(), value);
        assert!(value.get("operator_account_id").is_none());
    }
    #[test]
    fn text_is_plain_unicode_with_strict_fields() {
        let normalize = |text: &str| {
            SendText {
                text: text.into(),
                client_message_id: Uuid::new_v4(),
            }
            .normalize()
        };
        assert_eq!(normalize(" 你好\r\n😀 ").unwrap().text, "你好\n😀");
        assert!(normalize(&"😀".repeat(1000)).is_ok());
        for text in [" ", "\0", "a\rb", &"😀".repeat(1001)] {
            assert!(normalize(text).is_err());
        }
        assert_eq!(normalize("<img src=x>").unwrap().text, "<img src=x>");
        assert!(
            serde_json::from_value::<SendText>(
                serde_json::json!({"text":"x","client_message_id":Uuid::new_v4(),"images":[]})
            )
            .is_err()
        );
    }
}
