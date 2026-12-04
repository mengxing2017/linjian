use super::*;

pub(super) async fn post_summaries(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(page): Query<Page>,
) -> Result<axum::response::Response> {
    use axum::response::IntoResponse;
    let started = std::time::Instant::now();
    tracing::info!("school post summaries read started");
    let result = app
        .community
        .post_summaries(&actor, school, page.clone())
        .await;
    tracing::info!(
        elapsed_ms = started.elapsed().as_millis() as u64,
        row_count = result.as_ref().map(|rows| rows.len()).unwrap_or(0),
        succeeded = result.is_ok(),
        "school post summaries read"
    );
    let mut response = collection("post-summaries", result?, &page).into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("private, no-store"),
    );
    Ok(response)
}
pub(super) async fn posts(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Query(p): Query<Page>,
) -> Result<ApiResponse> {
    Ok(collection(
        "posts",
        a.community.posts(&actor, s, p.clone()).await?,
        &p,
    ))
}
pub(super) async fn detail(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(super::content_preferences::reading_resource(
        "posts",
        a.community.detail(&actor, s, id).await?,
    ))
}
pub(super) async fn create(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<CreatePostInput>("posts")?.into();
    let result = a.community.post(&actor, s, None, v).await?;
    a.activity.event(
        &actor,
        Some(s),
        "post_create",
        None,
        result["id"].as_str().and_then(|id| id.parse().ok()),
    );
    Ok(resource(
        "posts",
        crate::community::domain::public_post::project(result)?,
    ))
}
pub(super) async fn update(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document
        .decode::<UpdatePostInput>("posts")?
        .try_into()?;
    Ok(resource(
        "posts",
        crate::community::domain::public_post::project(
            a.community.post(&actor, s, Some(id), v).await?,
        )?,
    ))
}
pub(super) async fn delete_post(
    State(application): State<Application>,
    actor: Actor,
    Path((school, post)): Path<(Uuid, Uuid)>,
    ExpectedRevision(revision): ExpectedRevision,
) -> Result<ApiResponse> {
    application
        .community
        .delete_post(&actor, school, post, revision)
        .await?;
    Ok(completed())
}

pub(super) async fn set_audience(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    let input =
        input.decode::<crate::community::domain::SetPostAudience>("post-audience-settings")?;
    Ok(resource(
        "posts",
        crate::community::domain::public_post::project(
            app.community
                .set_audience(&actor, school, id, input)
                .await?,
        )?,
    ))
}
