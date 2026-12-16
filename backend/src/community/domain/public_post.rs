use crate::business::{Error, Result};
use chrono::{DateTime, FixedOffset};
use serde_json::Value;

pub fn summary(mut value: Value) -> Result<Value> {
    if value["state"] == "personally_hidden" {
        return Ok(super::content_preference::folded(value));
    }
    let content = value["content"].as_str().ok_or(Error::Unavailable)?;
    let excerpt = super::emoji::excerpt(content, 240);
    let cover = value["images"]
        .as_array()
        .and_then(|images| images.first())
        .cloned()
        .unwrap_or(Value::Null);
    let fields = value.as_object_mut().ok_or(Error::Unavailable)?;
    fields.remove("content");
    let image_count = fields
        .remove("images")
        .and_then(|images| images.as_array().map(Vec::len))
        .unwrap_or(0);
    fields.insert("image_count".into(), image_count.into());
    if let Some(items) = fields.remove("image_items") {
        fields.insert("image_previews".into(), items);
    }
    fields.remove("image_asset_ids");
    fields.insert("excerpt".into(), excerpt.into());
    fields.insert("cover".into(), cover);
    Ok(value)
}

pub fn project(value: Value) -> Result<Value> {
    if value["state"] == "personally_hidden" {
        return Ok(super::content_preference::folded(value));
    }
    let value = super::post_text::project(value);
    project_fields(value, false)
}

pub fn project_summary(mut value: Value) -> Result<Value> {
    if value["state"] == "personally_hidden" {
        return Ok(super::content_preference::folded(value));
    }
    let content = value
        .as_object_mut()
        .and_then(|fields| fields.remove("_summary_content"))
        .ok_or(Error::Unavailable)?;
    let content = content.as_str().ok_or(Error::Unavailable)?;
    value["excerpt"] = super::emoji::excerpt(content, 240).into();
    value["display_label"] = super::post_text::display_label(
        value["title"].as_str().unwrap_or_default(),
        content,
        value["image_count"].as_u64().unwrap_or(0) > 0,
    )
    .into();
    project_fields(value, true)
}

fn project_fields(value: Value, summary: bool) -> Result<Value> {
    let published_at = value["display_published_at"]
        .as_str()
        .ok_or(Error::Unavailable)?;
    let published_at =
        DateTime::parse_from_rfc3339(published_at).map_err(|_| Error::Unavailable)?;
    let published_at_text = published_at
        .with_timezone(&FixedOffset::east_opt(8 * 3600).unwrap())
        .format("%Y-%m-%d %H:%M")
        .to_string();
    let mut fields = serde_json::Map::new();
    for key in [
        "id",
        "school_id",
        "author_id",
        "title",
        "display_label",
        "tags",
        "audit_status",
        "visibility",
        "audience",
        "admin_author_only",
        "is_top",
        "browse",
        "revision",
        "display_published_at",
        "author_name",
        "author_avatar_url",
        "author_avatar_version",
        "verification_badges",
        "like_count",
        "collect_count",
        "comment_count",
        "liked",
        "can_interact",
        "can_share",
        "phone_verification_required",
    ] {
        if let Some(field) = value.get(key) {
            fields.insert(key.into(), field.clone());
        }
    }
    let content_fields: &[&str] = if summary {
        &["excerpt", "cover", "image_count", "image_previews"]
    } else {
        &["content", "images", "image_items", "image_asset_ids"]
    };
    for key in content_fields {
        if let Some(field) = value.get(*key) {
            fields.insert((*key).into(), field.clone());
        }
    }
    fields.insert("published_at_text".into(), Value::String(published_at_text));
    Ok(Value::Object(fields))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn public_writes_do_not_expose_internal_provenance_or_review_evidence() {
        let value = project(
            json!({"id":"post","created_via":"seed","seed_batch_id":"batch","created_by":"actor","approved_snapshot_id":"snapshot","source_projection":"message_v1","display_published_at":"2026-01-01T00:00:00Z","created_at":"2026-11-20T00:00:00Z","updated_at":"2026-11-20T01:00:00Z"}),
        ).unwrap();
        assert_eq!(value["published_at_text"], "2026-01-01 08:00");
        for field in [
            "created_via",
            "seed_batch_id",
            "created_by",
            "approved_snapshot_id",
            "source_projection",
            "is_initial_content",
            "created_at",
            "updated_at",
        ] {
            assert!(value.get(field).is_none());
        }
    }
    #[test]
    fn pin_state_survives_public_projection_and_summary() {
        for pinned in [true, false] {
            let value = project(json!({"is_top": pinned, "content":"notice", "images":[], "display_published_at":"2026-01-01T00:00:00Z"})).unwrap();
            assert_eq!(value["is_top"], pinned);
            assert_eq!(summary(value).unwrap()["is_top"], pinned);
        }
    }
    #[test]
    fn publication_text_uses_the_instant_not_the_original_offset_or_actor() {
        for source in ["miniapp", "web", "seed"] {
            for timestamp in [
                "2026-11-19T17:30:00Z",
                "2026-11-20T01:30:00+08:00",
                "2026-11-19T12:30:00-05:00",
            ] {
                let value = project(json!({"created_via":source,"display_published_at":timestamp}))
                    .unwrap();
                assert_eq!(value["published_at_text"], "2026-11-20 01:30");
            }
        }
        for timestamp in [Value::Null, json!("invalid")] {
            assert!(project(json!({"display_published_at":timestamp})).is_err());
        }
    }
    #[test]
    fn untitled_public_post_matches_the_shared_fixture() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../../api-contract/fixtures/post-untitled.json"
        ))
        .unwrap();
        let mut expected = fixture["data"]["attributes"].clone();
        expected["id"] = fixture["data"]["id"].clone();
        assert_eq!(project(expected.clone()).unwrap(), expected);
        assert_eq!(expected["title"], "");
        assert_eq!(expected["display_label"], expected["content"]);
    }
    #[test]
    fn public_post_matches_the_shared_fixture_without_creation_metadata() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../../api-contract/fixtures/post-created.json"
        ))
        .unwrap();
        let mut input = fixture["data"]["attributes"].clone();
        input["id"] = fixture["data"]["id"].clone();
        input["created_at"] = json!("2026-11-20T00:00:00Z");
        input["updated_at"] = json!("2026-11-20T01:00:00Z");
        let mut expected = fixture["data"]["attributes"].clone();
        expected["id"] = fixture["data"]["id"].clone();
        assert_eq!(project(input).unwrap(), expected);
    }
}
