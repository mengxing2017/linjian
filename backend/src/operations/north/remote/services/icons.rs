use super::{ApiResponse, IntoResponse, Path, Response, header, resource};
use crate::operations::domain::{operation_icons, services::icons};
use axum::http::StatusCode;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::json;

pub(super) async fn catalog() -> ApiResponse {
    let items: Vec<_> = icons::catalog()
        .map(|icon| {
            let mut value = json!(icon);
            value["icon_visual"] = json!(operation_icons::service(icon.name, None));
            value
        })
        .collect();
    resource("service-icons", json!({"id":"v1","items":items}))
}

pub(super) async fn image_v2(Path(file): Path<String>) -> Response {
    let Some(bytes) = file.strip_suffix(".png").and_then(operation_icons::png) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    (
        [
            (header::CONTENT_TYPE, "image/png"),
            (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    )
        .into_response()
}

pub(super) async fn image(Path(file): Path<String>) -> Response {
    let Some(name) = file.strip_suffix(".png") else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some(icon) = icons::catalog().find(|icon| icon.name == name) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    match STANDARD.decode(icon.png) {
        Ok(bytes) => (
            [
                (header::CONTENT_TYPE, "image/png"),
                (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
