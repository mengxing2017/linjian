use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ContentTarget {
    Post,
    Comment,
}
impl ContentTarget {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Post => "post",
            Self::Comment => "comment",
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetContentPreference {
    pub disliked: bool,
}
#[derive(Deserialize)]
pub struct ContentPreferenceQuery {
    pub target_type: ContentTarget,
    #[serde(flatten)]
    pub page: crate::business::Page,
}
pub fn hidden(school: Uuid, target: ContentTarget, id: Uuid) -> Value {
    json!({"id":id,"school_id":school,"state":"personally_hidden","target_type":target.as_str(),"target_id":id})
}
