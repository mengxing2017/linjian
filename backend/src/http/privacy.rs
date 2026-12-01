use axum::{
    body::{Body, to_bytes},
    extract::{Request, State},
    http::{StatusCode, header},
    middleware::Next,
    response::Response,
};
use sqlx::PgPool;

pub async fn project(State(pool): State<PgPool>, request: Request, next: Next) -> Response {
    if matches!(
        request.uri().path(),
        "/api/v1/system" | "/api/v1/auth/admin-login-captchas"
    ) {
        return next.run(request).await;
    }
    let response = next.run(request).await;
    let json = response
        .headers()
        .get(header::CONTENT_TYPE)
        .is_some_and(|value| value.as_bytes().starts_with(b"application/vnd.api+json"));
    if !json || !response.status().is_success() {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let projected = async {
        let bytes = to_bytes(body, 16 * 1024 * 1024).await.map_err(|_| ())?;
        let value: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| ())?;
        let projected = crate::identity::south::adapter::postgres::Repository(pool)
            .privacy_projection(value.clone())
            .await
            .map_err(|_| ())?;
        let changed = projected != value;
        if !changed {
            return Ok((bytes.to_vec(), false));
        }
        serde_json::to_vec(&projected)
            .map(|bytes| (bytes, changed))
            .map_err(|_| ())
    }
    .await;
    match projected {
        Ok((bytes, changed)) => {
            parts.headers.remove(header::CONTENT_LENGTH);
            if changed {
                parts
                    .headers
                    .insert(header::CACHE_CONTROL, "private, no-store".parse().unwrap());
            }
            Response::from_parts(parts, Body::from(bytes))
        }
        Err(()) => super::error::response(
            StatusCode::SERVICE_UNAVAILABLE,
            "unavailable",
            "隐私状态校验暂不可用，请稍后重试",
        ),
    }
}
