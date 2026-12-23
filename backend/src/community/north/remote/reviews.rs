use super::*;

pub(super) async fn reviews(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Query(mut p): Query<Page>,
) -> Result<axum::response::Response> {
    use axum::response::IntoResponse;
    if p.status.is_none() {
        p.status = Some("pending".into());
    }
    let rows = a.community.reviews.reviews(&actor, s, p.clone()).await?;
    let rows = rows
        .into_iter()
        .map(serde_json::to_value)
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(|_| crate::business::Error::Unavailable)?;
    let mut response = collection("post-reviews", rows, &p).into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("private, no-store"),
    );
    Ok(response)
}
pub(super) async fn review(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<axum::response::Response> {
    use axum::response::IntoResponse;
    let mut response = resource(
        "post-reviews",
        a.community.reviews.review(&actor, s, id).await?,
    )
    .into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("private, no-store"),
    );
    Ok(response)
}
pub(super) async fn moderate(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<Decision>("posts")?;
    Ok(resource(
        "posts",
        crate::community::domain::public_post::project(
            a.community
                .reviews
                .moderate(&actor, s, id, v, false)
                .await?,
        )?,
    ))
}
pub(super) async fn moderate_comment(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<Decision>("comments")?;
    Ok(resource(
        "comments",
        a.community.reviews.moderate(&actor, s, id, v, true).await?,
    ))
}
