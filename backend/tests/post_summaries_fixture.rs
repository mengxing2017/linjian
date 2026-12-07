use axum::{body::to_bytes, response::IntoResponse};
use linjian_api::{business::Page, community::domain::public_post, http::jsonapi::collection};
use serde_json::{Value, json};

#[tokio::test]
async fn summaries_match_the_contract_without_changing_full_posts() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/post-community.json"
    ))
    .unwrap();
    let mut post = fixture["data"]["attributes"].clone();
    post["id"] = fixture["data"]["id"].clone();
    post["liked"] = json!(false);
    post["can_interact"] = json!(true);
    post["can_share"] = json!(true);
    post["phone_verification_required"] = json!(false);
    let original = post.clone();
    let summary = public_post::summary(post).unwrap();
    let response = collection(
        "post-summaries",
        vec![summary],
        &Page {
            page: Some(1),
            page_size: Some(10),
            ..Default::default()
        },
    )
    .into_response();
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let expected: Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/post-summaries.json"
    ))
    .unwrap();
    assert_eq!(serde_json::from_slice::<Value>(&body).unwrap(), expected);
    assert_eq!(original["content"], "讨论正文");
}

#[test]
fn summaries_bound_unicode_and_only_expose_the_cover() {
    let post = json!({"content":"🌟".repeat(1000),"images":["first", "second"]});
    let summary = public_post::summary(post).unwrap();
    assert_eq!(summary["excerpt"].as_str().unwrap().chars().count(), 241);
    assert_eq!(summary["cover"], "first");
    assert!(summary.get("content").is_none());
    assert!(summary.get("images").is_none());
    let full = json!({"content":"校园正文".repeat(5000),"images":["first", "second"]});
    let original_size = serde_json::to_vec(&full).unwrap().len();
    assert!(
        serde_json::to_vec(&public_post::summary(full).unwrap())
            .unwrap()
            .len()
            < original_size / 10
    );
}

#[test]
fn dedicated_summary_projection_matches_the_full_projection_for_unicode_and_images() {
    let contents = [
        "校园正文".into(),
        "a".repeat(239),
        "a".repeat(240),
        "a".repeat(241),
        "e\u{301}".repeat(160),
        "👨‍👩‍👧‍👦".repeat(100),
        "🇨🇳".repeat(130),
        "😀".repeat(300),
        "a".to_owned() + &"\u{301}".repeat(300),
        " \n\t\u{200b}正文\n\u{2060}   后续 ".into(),
        "正文".repeat(8000),
    ];
    for content in contents {
        for title in [
            "".into(),
            "标题".into(),
            "a".repeat(79),
            "a".repeat(80),
            "a".repeat(81),
        ] {
            for images in [json!([]), json!(["first"]), json!(["first", "second"])] {
                let full = json!({
                    "id":"post", "school_id":"school", "title":title,
                    "content":content, "images":images, "image_items":[{"url":"preview"}],
                    "image_asset_ids":["internal"], "created_via":"seed", "liked":true,
                    "display_published_at":"2026-11-20T01:30:00+08:00"
                });
                let expected =
                    public_post::summary(public_post::project(full.clone()).unwrap()).unwrap();
                let mut input = full;
                let fields = input.as_object_mut().unwrap();
                let content = fields.remove("content").unwrap();
                let images = fields.remove("images").unwrap();
                let previews = fields.remove("image_items").unwrap();
                fields.insert("_summary_content".into(), content);
                fields.insert(
                    "image_count".into(),
                    images.as_array().unwrap().len().into(),
                );
                fields.insert("cover".into(), images[0].clone());
                fields.insert("image_previews".into(), previews);
                let summary = public_post::project_summary(input).unwrap();
                assert_eq!(summary, expected);
                for key in [
                    "content",
                    "_summary_content",
                    "images",
                    "image_items",
                    "image_asset_ids",
                    "created_via",
                ] {
                    assert!(summary.get(key).is_none(), "{key}");
                }
            }
        }
    }
}

#[test]
fn dedicated_summary_folds_hidden_content_and_rejects_missing_internal_text() {
    let hidden = json!({"id":"post","state":"personally_hidden","target_type":"post",
        "target_id":"post","_summary_content":"secret","excerpt":"secret","image_previews":["secret"]});
    assert_eq!(
        public_post::project_summary(hidden.clone()).unwrap(),
        public_post::summary(hidden).unwrap()
    );
    for content in [Value::Null, json!(42)] {
        assert!(public_post::project_summary(json!({"_summary_content":content})).is_err());
    }
    assert!(public_post::project_summary(json!({"content":"not an internal projection"})).is_err());
    assert!(
        public_post::project_summary(
            json!({"_summary_content":"body","display_published_at":"invalid"})
        )
        .is_err()
    );
}

#[test]
fn summary_sql_preserves_candidate_filtering_and_does_not_build_full_documents() {
    let full = include_str!("../src/community/south/adapter/postgres/post_list.sql");
    let summary = include_str!("../src/community/south/adapter/postgres/post_summaries.sql");
    let selection = |query: &str| {
        query
            .split("WHERE p.school_id=$1")
            .nth(1)
            .unwrap()
            .split("LIMIT $7 OFFSET $8")
            .next()
            .unwrap()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    };
    assert_eq!(selection(full), selection(summary));
    for forbidden in [
        "linjian_post_list_document",
        "linjian_public_post",
        "image_asset_ids",
        "linjian_post_image_urls",
    ] {
        assert!(!summary.contains(forbidden), "{forbidden}");
    }
}
