use super::*;

pub(super) async fn interaction_state(
    State(app): State<Application>,
    actor: Actor,
    Path((school, post)): Path<(Uuid, Uuid)>,
) -> Result<axum::response::Response> {
    use axum::response::IntoResponse;
    let mut response = resource(
        "post-interaction-states",
        app.community
            .interaction_state(&actor, school, post)
            .await?,
    )
    .into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("private, no-store"),
    );
    Ok(response)
}
pub(super) async fn reaction(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id, kind)): Path<(Uuid, Uuid, String)>,
    method: axum::http::Method,
) -> Result<ApiResponse> {
    a.community
        .react(&actor, s, id, &kind, method == axum::http::Method::PUT)
        .await?;
    Ok(completed())
}
pub(super) async fn reactions(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource(
        "reactions",
        a.community.reactions(&actor, s).await?,
    ))
}
pub(super) async fn follow(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    method: axum::http::Method,
) -> Result<ApiResponse> {
    a.community
        .follow(&actor, s, id, method == axum::http::Method::PUT)
        .await?;
    Ok(completed())
}
pub(super) async fn follows(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Query(query): Query<crate::community::domain::interaction::FollowQuery>,
) -> Result<ApiResponse> {
    Ok(resource(
        "accounts",
        a.community
            .follows(&actor, s, query.search.as_deref())
            .await?,
    ))
}
