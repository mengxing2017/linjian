use super::{ApiResponse, IntoResponse, Path, Response, header, resource};
use crate::operations::domain::{operation_icons, services::icons};
use axum::http::StatusCode;
use serde_json::json;

pub(super) async fn catalog() -> ApiResponse {
    let items: Vec<_> = icons::catalog()
        .map(|icon| {
            let mut value = json!(icon);
            value["icon_visual"] = json!(operation_icons::service(icon.name, None));
            value
        })
        .collect();
    resource("service-icons", json!({"id":"v2","items":items}))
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
