use super::*;

pub(super) async fn notices(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Query(page): Query<Page>,
) -> Result<ApiResponse> {
    Ok(collection(
        "notifications",
        a.community
            .notifications
            .notifications(&actor, s, page.clone())
            .await?,
        &page,
    ))
}
pub(super) async fn notification_summary(
    State(application): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
) -> Result<axum::response::Response> {
    use axum::response::IntoResponse;
    let summary = application
        .community
        .notifications
        .notification_summary(&actor, school)
        .await?;
    let mut response = resource("notification-summaries", summary).into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("private, no-store"),
    );
    Ok(response)
}
pub(super) async fn read(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    a.community.notifications.read(&actor, s, id).await?;
    Ok(completed())
}
