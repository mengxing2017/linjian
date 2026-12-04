use crate::business::{Error, Result, hash};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PostReview {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audience: Option<super::PostAudience>,
    pub id: Uuid,
    pub school_id: Uuid,
    pub school_name: String,
    pub author_id: Uuid,
    pub author_nickname: String,
    pub title: String,
    pub display_label: String,
    pub content: String,
    pub images: Vec<String>,
    pub tags: Vec<String>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub audit_status: String,
    pub visibility: String,
    pub is_top: bool,
    pub revision: i64,
    pub content_revision: i64,
    pub review_digest: String,
    pub decision_source: Option<super::moderation::DecisionSource>,
    pub decided_at: Option<chrono::DateTime<chrono::Utc>>,
    pub moderator_id: Option<Uuid>,
}

/// A versioned fingerprint of the complete review object, independent of publication summaries.
pub fn digest(post: &Value) -> Result<String> {
    let id = crate::business::uuid(post, "id")?;
    let school = crate::business::uuid(post, "school_id")?;
    let author = crate::business::uuid(post, "author_id")?;
    let revision = post["revision"].as_i64().ok_or(Error::Conflict)?;
    let content_revision = post["content_revision"].as_i64().ok_or(Error::Conflict)?;
    Ok(hash(
        &json!([
            "review-v1",
            school,
            id,
            author,
            revision,
            content_revision,
            post["title"],
            post["content"],
            post["images"],
            post["tags"]
        ])
        .to_string(),
    ))
}

pub fn approval_is_current(post: &Value, expected_digest: Option<&str>) -> Result<bool> {
    let current_digest = digest(post).map_err(|_| Error::Conflict)?;
    if expected_digest != Some(current_digest.as_str()) {
        return Err(Error::Conflict);
    }
    Ok(post["audit_status"] == "approved" && post["approved_snapshot_id"].is_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn repeated_approval_requires_matching_evidence_and_a_saved_snapshot() {
        let mut post = json!({"id":Uuid::nil(),"school_id":Uuid::nil(),"author_id":Uuid::nil(),"revision":1,"content_revision":1,"title":"标题","content":"正文","images":[],"tags":[],"audit_status":"approved","approved_snapshot_id":Uuid::new_v4()});
        let expected = digest(&post).unwrap();
        assert!(approval_is_current(&post, Some(&expected)).unwrap());
        assert!(matches!(
            approval_is_current(&post, None),
            Err(Error::Conflict)
        ));
        assert!(matches!(
            approval_is_current(&post, Some("outdated")),
            Err(Error::Conflict)
        ));
        post["approved_snapshot_id"] = Value::Null;
        assert!(!approval_is_current(&post, Some(&expected)).unwrap());
        post["revision"] = json!(2);
        assert!(matches!(
            approval_is_current(&post, Some(&expected)),
            Err(Error::Conflict)
        ));
        assert!(matches!(
            approval_is_current(&json!({}), Some(&expected)),
            Err(Error::Conflict)
        ));
    }
    #[test]
    fn full_text_attachments_and_revision_are_bound_but_display_names_are_not() {
        let mut post = json!({"id":Uuid::nil(),"school_id":Uuid::nil(),"author_id":Uuid::nil(),"revision":1,"content_revision":1,"title":"标题","content":"全文末尾","images":[],"tags":[]});
        let original = digest(&post).unwrap();
        for (key, value) in [
            ("content", json!("全文末尾修改")),
            ("images", json!(["image"])),
            ("tags", json!(["tag"])),
            ("revision", json!(2)),
        ] {
            let mut changed = post.clone();
            changed[key] = value;
            assert_ne!(original, digest(&changed).unwrap());
        }
        post["school_name"] = json!("显示名称修改");
        post["author_nickname"] = json!("昵称修改");
        post["display_label"] = json!("展示算法调整");
        assert_eq!(original, digest(&post).unwrap());
        post["title"] = json!("");
        assert_ne!(original, digest(&post).unwrap());
    }
}
