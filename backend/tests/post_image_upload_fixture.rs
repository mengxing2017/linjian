use axum::{body::to_bytes, response::IntoResponse};
use linjian_api::http::jsonapi::singleton;
use serde_json::Value;

#[tokio::test]
async fn compressed_upload_metadata_matches_the_contract() {
    for document in [
        include_str!("../../api-contract/fixtures/post-image-upload.json"),
        include_str!("../../api-contract/fixtures/feedback-image-upload.json"),
    ] {
        let fixture: Value = serde_json::from_str(document).unwrap();
        let response = singleton(
            "media",
            fixture["data"]["id"].as_str().unwrap(),
            fixture["data"]["attributes"].clone(),
        )
        .into_response();
        let body = to_bytes(response.into_body(), 65536).await.unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&body).unwrap(), fixture);
    }
}
