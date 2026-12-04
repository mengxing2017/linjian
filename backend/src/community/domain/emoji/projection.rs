//! Reading projection only. Original text remains the write/edit contract.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashMap, sync::LazyLock};
use unicode_segmentation::UnicodeSegmentation;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Segment {
    Text { text: String },
    Emoji { id: String, fallback: String },
}

#[derive(Deserialize)]
struct Entry {
    id: String,
    unicode: String,
    fallback: String,
}

static CATALOG: LazyLock<HashMap<String, Entry>> = LazyLock::new(|| {
    let entries: Vec<Entry> = serde_json::from_str(include_str!("catalog.json")).unwrap();
    let mut map = HashMap::new();
    for entry in entries {
        let aliases = match entry.unicode.as_str() {
            "❤️" => vec!["❤".to_owned(), entry.unicode.clone()],
            "✌️" => vec!["✌".to_owned(), entry.unicode.clone()],
            _ => vec![entry.unicode.clone()],
        };
        for alias in aliases {
            map.insert(
                alias,
                Entry {
                    id: entry.id.clone(),
                    unicode: entry.unicode.clone(),
                    fallback: entry.fallback.clone(),
                },
            );
        }
    }
    map
});
static ENGLISH: LazyLock<HashMap<String, String>> =
    LazyLock::new(|| serde_json::from_str(include_str!("english.json")).unwrap());

fn unknown_emoji(value: &str) -> bool {
    // Known sequences use the generated Unicode dictionary. Reserve the emoji
    // blocks for forward-version sequences; do not classify plain digits/©.
    !value.contains('\u{fe0e}')
        && value
            .chars()
            .any(|c| matches!(c as u32, 0x1f000..=0x1faff) || c == '\u{20e3}')
}

pub fn segments(value: &str) -> Vec<Segment> {
    let mut result = Vec::new();
    let mut plain = String::new();
    for cluster in value.graphemes(true) {
        if let Some(entry) = CATALOG.get(cluster) {
            if !plain.is_empty() {
                result.push(Segment::Text {
                    text: std::mem::take(&mut plain),
                });
            }
            result.push(Segment::Emoji {
                id: entry.id.clone(),
                fallback: entry.fallback.clone(),
            });
        } else if let Some(fallback) = ENGLISH.get(cluster) {
            plain.push_str(fallback);
        } else if unknown_emoji(cluster) {
            plain.push_str(":emoji_u");
            plain.push_str(
                &cluster
                    .chars()
                    .map(|c| format!("{:X}", c as u32))
                    .collect::<Vec<_>>()
                    .join("_"),
            );
            plain.push(':');
        } else {
            plain.push_str(cluster);
        }
    }
    if !plain.is_empty() {
        result.push(Segment::Text { text: plain });
    }
    // Long emoji-only posts must not expand into megabytes of repeated objects.
    // Readers normalize text runs through their fixed 40-item catalog, while
    // unsupported sequences have already become server-generated English text.
    if result.len() > 512 {
        let unicode_by_id: HashMap<&str, &str> = CATALOG
            .values()
            .map(|entry| (entry.id.as_str(), entry.unicode.as_str()))
            .collect();
        let text = result
            .iter()
            .map(|part| match part {
                Segment::Text { text } => text.as_str(),
                Segment::Emoji { id, .. } => unicode_by_id[id.as_str()],
            })
            .collect::<String>();
        return vec![Segment::Text { text }];
    }
    result
}

/// Take complete graphemes within a scalar-value budget, then add an ellipsis.
pub fn excerpt(value: &str, budget: usize) -> String {
    if value.chars().count() <= budget {
        return value.into();
    }
    let mut result = String::new();
    let mut count = 0;
    for cluster in value.graphemes(true) {
        let size = cluster.chars().count();
        if count + size > budget {
            break;
        }
        result.push_str(cluster);
        count += size;
    }
    result.push('…');
    result
}

const FIELDS: &[&str] = &[
    "title",
    "content",
    "excerpt",
    "display_label",
    "post_display_label",
    "summary",
];

fn project_fields(value: &mut Value) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(project_fields),
        Value::Object(fields) => {
            fields.remove("preview_segments");
            fields.remove("quote_segments");
            fields.remove("row_labels_segments");
            // Always discard pre-privacy projections. Removed/rewritten original
            // text must never survive in a stale display fragment.
            for field in FIELDS {
                fields.remove(&format!("{field}_segments"));
            }
            for child in fields.values_mut() {
                if child.is_array() || child.is_object() {
                    project_fields(child);
                }
            }
            if let Some(labels) = fields.get("row_labels").and_then(Value::as_array) {
                let projected: Vec<_> = labels
                    .iter()
                    .filter_map(Value::as_str)
                    .map(segments)
                    .collect();
                if projected.len() == labels.len()
                    && labels.iter().zip(&projected).any(|(raw, parts)| {
                        parts
                            != &vec![Segment::Text {
                                text: raw.as_str().unwrap().into(),
                            }]
                    })
                {
                    fields.insert(
                        "row_labels_segments".into(),
                        serde_json::to_value(projected).unwrap(),
                    );
                }
            }
            for field in FIELDS {
                if let Some(text) = fields.get(*field).and_then(Value::as_str) {
                    let display = segments(text);
                    // Sparse additive fields preserve old plain-text payloads and
                    // avoid duplicating every string in JSON:API responses.
                    if display != vec![Segment::Text { text: text.into() }] && !text.is_empty() {
                        fields.insert(
                            format!("{field}_segments"),
                            serde_json::to_value(display).unwrap(),
                        );
                    }
                }
            }
            if fields.contains_key("content_segments")
                && let Some(content) = fields
                    .get("content")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
            {
                fields.insert(
                    "preview_segments".into(),
                    serde_json::to_value(segments(&excerpt(&content, 240))).unwrap(),
                );
                fields.insert(
                    "quote_segments".into(),
                    serde_json::to_value(segments(
                        &crate::community::domain::comment_projection::excerpt(&content),
                    ))
                    .unwrap(),
                );
            }
        }
        _ => {}
    }
}

pub fn project_resource(kind: &str, value: &mut Value) {
    if matches!(
        kind,
        "posts"
            | "post-summaries"
            | "comments"
            | "community-user-comments"
            | "comment-threads"
            | "comment-contexts"
            | "post-reviews"
            | "post-management"
            | "hot-posts"
            | "post-seed-items"
            | "post-seed-batches"
            | "operation-post-options"
            | "post-imports"
            | "post-recommendation-previews"
            | "cases"
    ) {
        project_fields(value);
    }
}

/// Called again after privacy redaction, so fragments cannot leak deleted text.
pub fn project_document(document: &mut Value) {
    fn resource(value: &mut Value) {
        if let Some(kind) = value["type"].as_str().map(str::to_owned)
            && let Some(attributes) = value.get_mut("attributes")
        {
            project_resource(&kind, attributes);
        }
    }
    if let Some(data) = document.get_mut("data") {
        match data {
            Value::Array(items) => items.iter_mut().for_each(resource),
            Value::Object(_) => resource(data),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn keyboard_and_platform_choices_have_identical_graphics() {
        assert_eq!(
            segments("😀"),
            vec![Segment::Emoji {
                id: "grinning".into(),
                fallback: ":grinning:".into()
            }]
        );
        assert_eq!(segments("❤"), segments("❤️"));
        assert_eq!(
            segments("© 1 :grinning: <script>"),
            vec![Segment::Text {
                text: "© 1 :grinning: <script>".into()
            }]
        );
    }
    #[test]
    fn unsupported_sequences_are_one_semantic_shortcode() {
        for value in ["👩‍💻", "👨‍👩‍👧‍👦", "👍🏽", "🇨🇳", "1️⃣", "©️"]
        {
            let display = segments(value);
            assert!(
                matches!(&display[..], [Segment::Text { text }] if text.starts_with(':') && text.ends_with(':') && text.is_ascii()),
                "{value}: {display:?}"
            );
        }
        assert_eq!(
            segments("👩‍💻"),
            vec![Segment::Text {
                text: ":woman_technologist:".into()
            }]
        );
        assert!(
            matches!(&segments("\u{1faff}")[..], [Segment::Text { text }] if text == ":emoji_u1FAFF:")
        );
    }
    #[test]
    fn long_emoji_runs_stay_compact_without_losing_english_fallback() {
        let input = format!("{}👩‍💻", "😀😃".repeat(9998));
        let display = segments(&input);
        assert_eq!(display.len(), 1);
        for (label, content) in [
            (
                "plain-long-with-one-emoji",
                format!("{}😀", "文".repeat(19999)),
            ),
            ("platform-only", "😀".repeat(20000)),
            ("unsupported-zwj", "👩‍💻".repeat(6666)),
        ] {
            let mut resource = serde_json::json!({ "content": content });
            project_resource("posts", &mut resource);
            let bytes = serde_json::to_vec(&resource).unwrap().len();
            assert!(bytes < 256 * 1024, "{label}: {bytes}");
            println!("emoji-projection-budget {label}: {bytes} bytes");
        }
        assert!(serde_json::to_vec(&display).unwrap().len() < 100_000);
        assert!(
            matches!(&display[0], Segment::Text { text } if text.starts_with("😀😃") && text.ends_with(":woman_technologist:"))
        );
    }
    #[test]
    fn snippets_never_split_a_family() {
        assert_eq!(excerpt("a👨‍👩‍👧‍👦z", 3), "a…");
        assert_eq!(excerpt("😀😀x", 2), "😀😀…");
    }
    #[test]
    fn preview_and_quote_are_bounded_independently() {
        let mut value = json!({"content": format!("😀{}", "文".repeat(500))});
        project_resource("comments", &mut value);
        let preview: Vec<Segment> =
            serde_json::from_value(value["preview_segments"].clone()).unwrap();
        let quote: Vec<Segment> = serde_json::from_value(value["quote_segments"].clone()).unwrap();
        assert_eq!(
            preview,
            segments(&excerpt(value["content"].as_str().unwrap(), 240))
        );
        assert_eq!(
            quote,
            segments(&crate::community::domain::comment_projection::excerpt(
                value["content"].as_str().unwrap()
            ))
        );
        value["content"] = json!("已注销");
        project_resource("comments", &mut value);
        assert!(value.get("preview_segments").is_none());
        assert!(value.get("quote_segments").is_none());
    }
    #[test]
    fn import_and_seed_labels_share_the_reading_projection() {
        let mut value = json!({"row_labels": ["😀", "👩‍💻", "正文"]});
        project_resource("post-seed-batches", &mut value);
        assert_eq!(value["row_labels_segments"][0][0]["id"], "grinning");
        assert_eq!(
            value["row_labels_segments"][1][0]["text"],
            ":woman_technologist:"
        );
        value["row_labels"] = json!(["已删除"]);
        project_resource("post-seed-batches", &mut value);
        assert!(value.get("row_labels_segments").is_none());
    }
    #[test]
    fn privacy_reprojection_removes_stale_segments() {
        let mut document =
            json!({"data":{"type":"comments","id":"c","attributes":{"content":"秘密😀"}}});
        project_document(&mut document);
        assert!(document["data"]["attributes"]["content_segments"].is_array());
        assert!(document["data"]["attributes"]["preview_segments"].is_array());
        assert!(document["data"]["attributes"]["quote_segments"].is_array());
        document["data"]["attributes"]["content"] = json!("已注销");
        project_document(&mut document);
        assert!(
            document["data"]["attributes"]
                .get("content_segments")
                .is_none()
        );
    }
}
