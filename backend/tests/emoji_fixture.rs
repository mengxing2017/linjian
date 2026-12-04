use axum::{body::to_bytes, response::IntoResponse};
use linjian_api::{community::domain::emoji::segments, http::jsonapi::singleton};
use serde_json::{Value, json};
#[tokio::test]
async fn platform_emoji_preview_matches_shared_contract_fixture() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/emoji-preview.json"
    ))
    .unwrap();
    let response = singleton(
        "emoji-previews",
        fixture["response"]["data"]["id"].as_str().unwrap(),
        json!({"segments":segments(fixture["input"].as_str().unwrap())}),
    )
    .into_response();
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&body).unwrap(),
        fixture["response"]
    );
}
