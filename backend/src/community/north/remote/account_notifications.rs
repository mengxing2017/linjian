use super::*;
use crate::community::domain::account_notifications::AccountNotificationQuery;
use axum::response::{IntoResponse, Response};

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct EmptyQuery {}

pub(super) async fn account_read_all(
    State(application): State<Application>,
    actor: Actor,
    Query(_query): Query<EmptyQuery>,
    body: axum::body::Bytes,
) -> Result<Response> {
    crate::business::require(body.is_empty(), "全部已读不接受请求体")?;
    application
        .community
        .account_notifications
        .read_all_account_notifications(&actor)
        .await?;
    Ok(private(completed()))
}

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
        a.community
            .account_notifications
            .account_notifications(&actor, query)
            .await?,
        &page,
    )))
}
pub(super) async fn account_summary(
    State(a): State<Application>,
    actor: Actor,
) -> Result<Response> {
    Ok(private(resource(
        "account-notification-summaries",
        a.community
            .account_notifications
            .account_notification_summary(&actor)
            .await?,
    )))
}
pub(super) async fn account_read(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<Response> {
    a.community
        .account_notifications
        .read_account_notification(&actor, id)
        .await?;
    Ok(private(completed()))
}

pub(super) async fn account_delete(
    State(application): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    Query(_query): Query<EmptyQuery>,
    body: axum::body::Bytes,
) -> Result<Response> {
    crate::business::require(body.is_empty(), "删除通知不接受请求体")?;
    application
        .community
        .account_notifications
        .delete_account_notification(&actor, id)
        .await?;
    Ok(private(completed()))
}
