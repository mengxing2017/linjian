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
