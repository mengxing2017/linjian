use crate::{
    bootstrap::Application,
    business::{Actor, Error, Result, text},
    http::jsonapi::{Input, completed, resource, singleton},
    identity::domain::cancellation::*,
};
use axum::{
    Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use uuid::Uuid;

fn native(headers: &HeaderMap) -> Result<()> {
    if headers.contains_key(header::ORIGIN) {
        return Err(Error::Forbidden);
    }
    Ok(())
}
async fn challenge(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    input: Input,
) -> Result<Response> {
    native(&headers)?;
    require_miniapp(&actor)?;
    let input: ChallengeInput = input.decode("cancellation-challenges")?;
    let (appid, openid) = app
        .integrations
        .wechat_identity(&text(&input.code, 1, 256)?)
        .await?;
    Ok(singleton(
        "cancellation-challenges",
        "current",
        app.lifecycle.challenge(&actor, &appid, &openid).await?,
    )
    .into_response())
}
async fn cancel(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    input: Input,
) -> Result<Response> {
    native(&headers)?;
    let value = app
        .lifecycle
        .cancel(&actor, input.decode("account-cancellations")?)
        .await?;
    Ok((
        StatusCode::ACCEPTED,
        resource("account-cancellations", value),
    )
        .into_response())
}
async fn receipt(
    State(app): State<Application>,
    headers: HeaderMap,
    input: Input,
) -> Result<Response> {
    native(&headers)?;
    Ok(resource(
        "account-cancellations",
        app.lifecycle
            .receipt(input.decode("account-cancellation-status")?)
            .await?,
    )
    .into_response())
}
#[derive(Deserialize)]
struct Page {
    #[serde(default = "first")]
    page: i64,
}
fn first() -> i64 {
    1
}
async fn blocks(
    State(app): State<Application>,
    actor: Actor,
    Query(page): Query<Page>,
) -> Result<Response> {
    Ok(resource(
        "miniapp-registration-blocks",
        app.lifecycle.blocks(&actor, page.page).await?,
    )
    .into_response())
}
async fn cleanup_requests(
    State(app): State<Application>,
    actor: Actor,
    Query(page): Query<Page>,
) -> Result<Response> {
    Ok(resource(
        "account-cancellations",
        app.lifecycle.cleanup_requests(&actor, page.page).await?,
    )
    .into_response())
}
async fn create(State(app): State<Application>, actor: Actor, input: Input) -> Result<Response> {
    let input: BlockInput = input.decode("miniapp-registration-blocks")?;
    app.identity
        .verify_current_password(&actor, &input.admin_password)
        .await?;
    Ok(resource(
        "miniapp-registration-blocks",
        app.lifecycle.create_block(&actor, input).await?,
    )
    .into_response())
}
async fn revoke(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    input: Input,
) -> Result<Response> {
    let input: RevokeInput = input.decode("miniapp-registration-blocks")?;
    app.identity
        .verify_current_password(&actor, &input.admin_password)
        .await?;
    app.lifecycle.revoke_block(&actor, id, input).await?;
    Ok(completed().into_response())
}
async fn no_store(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    response
}
pub fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/account-cancellations", get(cleanup_requests))
        .route(
            "/api/v1/auth/miniapp/cancellation-challenges",
            post(challenge),
        )
        .route("/api/v1/auth/miniapp/account-cancellations", post(cancel))
        .route(
            "/api/v1/auth/miniapp/account-cancellations/status",
            post(receipt),
        )
        .route(
            "/api/v1/miniapp-registration-blocks",
            get(blocks).post(create),
        )
        .route(
            "/api/v1/miniapp-registration-blocks/{id}/revoke",
            post(revoke),
        )
        .layer(axum::extract::DefaultBodyLimit::max(16384))
        .layer(axum::middleware::map_response(no_store))
}
