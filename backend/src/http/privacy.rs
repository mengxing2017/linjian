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
    let endpoint = super::home_reads::endpoint(request.uri().path());
    let response = next.run(request).await;
    let json = response
        .headers()
        .get(header::CONTENT_TYPE)
        .is_some_and(|value| value.as_bytes().starts_with(b"application/vnd.api+json"));
    if !json || !response.status().is_success() {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let started = std::time::Instant::now();
    if let Some(endpoint) = endpoint {
        tracing::info!(endpoint, stage = "privacy", "home read stage started");
    }
    let projected = async {
        let bytes = to_bytes(body, 16 * 1024 * 1024).await.map_err(|_| ())?;
        let value: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| ())?;
        let (mut projected, changed) = crate::identity::south::adapter::postgres::Repository(pool)
            .privacy_projection_checked(value)
            .await
            .map_err(|_| ())?;
        if !changed {
            return Ok((bytes, false));
        }
        crate::community::domain::emoji::project_document(&mut projected);
        Ok((
            serde_json::to_vec(&projected).map_err(|_| ())?.into(),
            changed,
        ))
    }
    .await;
    if let Some(endpoint) = endpoint {
        tracing::info!(
            endpoint,
            stage = "privacy",
            elapsed_ms = started.elapsed().as_millis() as u64,
            succeeded = projected.is_ok(),
            "home read stage completed"
        );
    }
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
