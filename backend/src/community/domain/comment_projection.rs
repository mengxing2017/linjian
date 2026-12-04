use serde_json::Value;

/// Normalize a short, plain-text direct-parent quote without copying an ancestor chain.
pub fn excerpt(content: &str) -> String {
    let cleaned: String = content
        .chars()
        .filter(|c| !c.is_control() || c.is_whitespace())
        .collect();
    let cleaned = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.chars().count() > 80 {
        super::emoji::excerpt(&cleaned, 79)
    } else {
        cleaned
    }
}

pub fn project(mut value: Value) -> Value {
    if value["state"] == "personally_hidden" && value.get("author_id").is_some() {
        return super::content_preference::folded(value);
    }
    match &mut value {
        Value::Array(items) => {
            for item in items {
                *item = project(item.take());
            }
        }
        Value::Object(fields) => {
            if let Some(Value::Object(context)) = fields.get_mut("reply_context")
                && let Some(text) = context.get("excerpt").and_then(Value::as_str)
            {
                context.insert("excerpt".into(), excerpt(text).into());
            }
            for child in fields.values_mut() {
                if child.is_array() || child.is_object() {
                    *child = project(child.take());
                }
            }
        }
        _ => {}
    }
    value
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn direct_parent_quotes_are_plain_bounded_unicode_text() {
        assert_eq!(excerpt("第一行\n\t第二行\0"), "第一行 第二行");
        assert_eq!(excerpt(&"😀".repeat(81)), "😀".repeat(79) + "…");
        assert_eq!(excerpt("<b>文字</b>"), "<b>文字</b>");
        let value = project(
            serde_json::json!({"replies":[{"reply_context":{"state":"available","excerpt":"😀".repeat(90)}}]}),
        );
        assert_eq!(
            value["replies"][0]["reply_context"]["excerpt"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            80
        );
    }
}
