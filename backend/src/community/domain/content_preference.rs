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

pub fn folded(value: Value) -> Value {
    let mut fields = serde_json::Map::new();
    for key in [
        "id",
        "school_id",
        "state",
        "target_type",
        "target_id",
        "author_id",
        "author_name",
        "author_avatar_url",
        "author_avatar_version",
    ] {
        if let Some(field) = value.get(key) {
            fields.insert(key.into(), field.clone());
        }
    }
    if value["target_type"] == "comment" {
        for key in ["post_id", "parent_id", "root_id"] {
            if let Some(field) = value.get(key) {
                fields.insert(key.into(), field.clone());
            }
        }
    }
    Value::Object(fields)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folded_projection_matches_the_contract_and_discards_all_content() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../../api-contract/fixtures/personally-hidden-post-list.json"
        ))
        .unwrap();
        let mut expected = fixture["data"][0]["attributes"].clone();
        expected["id"] = fixture["data"][0]["id"].clone();
        let mut input = expected.clone();
        for field in [
            "title",
            "content",
            "excerpt",
            "images",
            "image_items",
            "content_segments",
            "title_segments",
            "tags",
            "like_count",
            "comment_count",
            "display_label",
            "_post",
        ] {
            input[field] = json!("不得外泄");
        }
        assert_eq!(folded(input.clone()), expected);
        assert_eq!(
            super::super::public_post::project(input.clone()).unwrap(),
            expected
        );
        assert_eq!(super::super::public_post::summary(input).unwrap(), expected);
    }
}
