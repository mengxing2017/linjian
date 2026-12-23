use crate::{
    bootstrap::Application,
    business::{Error, Result},
    http::jsonapi::{Input, resource, singleton},
    onboarding::domain::{Command, Start},
};
use axum::{
    Router,
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
fn response(value: impl IntoResponse) -> Response {
    let mut value = value.into_response();
    value
        .headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    value
}
async fn no_store(value: Response) -> Response {
    response(value)
}
async fn upload_avatar(
    State(app): State<Application>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Result<Response> {
    if headers.contains_key(header::ORIGIN) {
        return Err(Error::Forbidden);
    }
    let ticket = headers
        .get("x-linjian-onboarding-ticket")
        .and_then(|value| value.to_str().ok())
        .ok_or(Error::Unauthorized)?;
    let key = headers
        .get("idempotency-key")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse().ok())
        .ok_or_else(|| Error::Invalid("缺少上传标识".into()))?;
    let value = app
        .onboarding
        .upload_avatar(ticket, bytes.to_vec(), key, app.options.files.clone())
        .await?;
    Ok(response(singleton(
        "miniapp-avatar-assets",
        value["id"].as_str().ok_or(Error::Unavailable)?,
        value.clone(),
    )))
}
async fn start(
    State(app): State<Application>,
    headers: HeaderMap,
    input: Input,
) -> Result<Response> {
    if headers.contains_key(header::ORIGIN) {
        return Err(Error::Forbidden);
    }
    let value: Start = input.decode("onboarding")?;
    Ok(response(singleton(
        "onboarding",
        "current",
        app.onboarding
            .start_with_code(&value.code, &app.integrations)
            .await?,
    )))
}
async fn command(
    State(app): State<Application>,
    Path(action): Path<String>,
    headers: HeaderMap,
    input: Input,
) -> Result<Response> {
    if headers.contains_key(header::ORIGIN) {
        return Err(Error::Forbidden);
    }
    if !matches!(
        action.as_str(),
        "status" | "confirm" | "complete" | "cancel"
    ) {
        return Err(Error::NotFound);
    }
    let value: Command = input.decode("onboarding")?;
    let result = app.onboarding.command(&action, value).await?;
    Ok(response(singleton("onboarding", "current", result)))
}
#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    query: String,
    #[serde(default = "first")]
    page: i64,
}
fn first() -> i64 {
    1
}
async fn schools(State(app): State<Application>, Query(search): Query<Search>) -> Result<Response> {
    Ok(response(resource(
        "onboarding-schools",
        app.onboarding.schools(&search.query, search.page).await?,
    )))
}
pub fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/auth/miniapp/onboarding", post(start))
        .route("/api/v1/auth/miniapp/onboarding/{action}", post(command))
        .route("/api/v1/onboarding/schools", get(schools))
        .layer(axum::extract::DefaultBodyLimit::max(16_384))
        .merge(
            Router::new()
                .route(
                    "/api/v1/auth/miniapp/onboarding/avatar-assets",
                    post(upload_avatar),
                )
                .layer(axum::extract::DefaultBodyLimit::max(5 * 1024 * 1024)),
        )
        .layer(axum::middleware::map_response(no_store))
}
