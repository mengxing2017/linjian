use super::*;
use crate::community::domain::account_notifications::AccountNotificationQuery;
use axum::response::{IntoResponse, Response};
fn private(response: ApiResponse) -> Response {
    let mut response = response.into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("private, no-store"),
    );
    response
}
pub(super) async fn account_notices(
    State(a): State<Application>,
    actor: Actor,
    Query(query): Query<AccountNotificationQuery>,
) -> Result<Response> {
    let page = query.page()?;
    Ok(private(collection(
        "notifications",
        a.community.account_notifications(&actor, query).await?,
        &page,
    )))
}
pub(super) async fn account_summary(
    State(a): State<Application>,
    actor: Actor,
) -> Result<Response> {
    Ok(private(resource(
        "account-notification-summaries",
        a.community.account_notification_summary(&actor).await?,
    )))
}
pub(super) async fn account_read(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<Response> {
    a.community.read_account_notification(&actor, id).await?;
    Ok(private(completed()))
}
