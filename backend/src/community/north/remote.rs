mod post_management;
pub mod post_seed;
use crate::{
    bootstrap::Application,
    business::{Actor, Decision, Page, Result, Revision},
    community::domain::{CommentInput, CreatePostInput, UpdatePostInput},
    http::jsonapi::{ApiResponse, Input, collection, completed, resource},
};
use axum::{
    Router,
    extract::{Path, Query, State},
    routing::{get, post, put},
};
use serde_json::Value;
use uuid::Uuid;
async fn reviews(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Query(mut p): Query<Page>,
) -> Result<axum::response::Response> {
    use axum::response::IntoResponse;
    if p.status.is_none() {
        p.status = Some("pending".into());
    }
    let rows = a.community.reviews(&actor, s, p.clone()).await?;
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
async fn review(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<axum::response::Response> {
    use axum::response::IntoResponse;
    let mut response =
        resource("post-reviews", a.community.review(&actor, s, id).await?).into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("private, no-store"),
    );
    Ok(response)
}
async fn post_summaries(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(page): Query<Page>,
) -> Result<axum::response::Response> {
    use axum::response::IntoResponse;
    let started = std::time::Instant::now();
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
async fn posts(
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
async fn detail(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource("posts", a.community.detail(&actor, s, id).await?))
}
async fn interaction_state(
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
async fn create(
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
async fn update(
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
async fn visibility(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<Value>("posts")?;
    Ok(resource(
        "posts",
        crate::community::domain::public_post::project(
            a.community.visibility(&actor, s, id, v).await?,
        )?,
    ))
}
async fn moderate(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<Decision>("posts")?;
    Ok(resource(
        "posts",
        crate::community::domain::public_post::project(
            a.community.moderate(&actor, s, id, v, false).await?,
        )?,
    ))
}
async fn comment_visibility(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<crate::community::domain::SetCommentVisibility>("comments")?;
    Ok(resource(
        "comments",
        a.community.comment_visibility(&actor, s, id, v).await?,
    ))
}
async fn moderate_comment(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<Decision>("comments")?;
    Ok(resource(
        "comments",
        a.community.moderate(&actor, s, id, v, true).await?,
    ))
}
async fn comments(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    Query(p): Query<Page>,
) -> Result<ApiResponse> {
    Ok(collection(
        "comments",
        a.community.comments(&actor, s, Some(id), p.clone()).await?,
        &p,
    ))
}
async fn all_comments(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Query(p): Query<Page>,
) -> Result<ApiResponse> {
    Ok(collection(
        "comments",
        a.community.comments(&actor, s, None, p.clone()).await?,
        &p,
    ))
}
async fn comment(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<CommentInput>("comments")?;
    let result = a.community.comment(&actor, s, id, v).await?;
    a.activity
        .event(&actor, Some(s), "comment_create", None, Some(id));
    Ok(resource("comments", result))
}
async fn delete_comment(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<Revision>("comments")?;
    a.community
        .delete_comment(&actor, s, id, v.revision)
        .await?;
    Ok(completed())
}
async fn reaction(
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
async fn reactions(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource(
        "reactions",
        a.community.reactions(&actor, s).await?,
    ))
}
async fn follow(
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
async fn follows(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource("accounts", a.community.follows(&actor, s).await?))
}
async fn notices(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Query(page): Query<Page>,
) -> Result<ApiResponse> {
    Ok(collection(
        "notifications",
        a.community.notifications(&actor, s, page.clone()).await?,
        &page,
    ))
}
async fn notification_summary(
    State(application): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
) -> Result<axum::response::Response> {
    use axum::response::IntoResponse;
    let summary = application
        .community
        .notification_summary(&actor, school)
        .await?;
    let mut response = resource("notification-summaries", summary).into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("private, no-store"),
    );
    Ok(response)
}
async fn read(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    a.community.read(&actor, s, id).await?;
    Ok(completed())
}
async fn cases(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Query(page): Query<Page>,
) -> Result<ApiResponse> {
    Ok(collection(
        "cases",
        a.community.cases(&actor, s, page.clone()).await?,
        &page,
    ))
}
async fn case(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<Value>("cases")?;
    Ok(resource("cases", a.community.case(&actor, s, v).await?))
}
async fn resolve(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<crate::community::domain::case::ResolveCaseInput>("cases")?;
    Ok(resource(
        "cases",
        a.community.resolve(&actor, s, id, v).await?,
    ))
}
pub fn router() -> Router<Application> {
    Router::new()
        .merge(hot_posts::router())
        .route(
            "/api/v1/schools/{school}/posts/{id}/interaction-state",
            get(interaction_state),
        )
        .merge(post_management::router())
        .route("/api/v1/schools/{school}/post-reviews", get(reviews))
        .route("/api/v1/schools/{school}/posts/{id}/review", get(review))
        .route(
            "/api/v1/schools/{school}/post-summaries",
            get(post_summaries),
        )
        .route("/api/v1/schools/{school}/posts", get(posts).post(create))
        .route(
            "/api/v1/schools/{school}/posts/{id}",
            get(detail).put(update),
        )
        .route(
            "/api/v1/schools/{school}/posts/{id}/visibility",
            put(visibility),
        )
        .route(
            "/api/v1/schools/{school}/posts/{id}/moderation-decisions",
            post(moderate),
        )
        .route(
            "/api/v1/schools/{school}/posts/{id}/comments",
            get(comments).post(comment),
        )
        .route("/api/v1/schools/{school}/comments", get(all_comments))
        .route(
            "/api/v1/schools/{school}/comments/{id}/visibility",
            put(comment_visibility),
        )
        .route(
            "/api/v1/schools/{school}/comments/{id}",
            axum::routing::delete(delete_comment),
        )
        .route(
            "/api/v1/schools/{school}/comments/{id}/moderation-decisions",
            post(moderate_comment),
        )
        .route(
            "/api/v1/schools/{school}/posts/{id}/reactions/{kind}",
            put(reaction).delete(reaction),
        )
        .route("/api/v1/schools/{school}/reactions", get(reactions))
        .route("/api/v1/schools/{school}/follows", get(follows))
        .route(
            "/api/v1/schools/{school}/follows/{id}",
            put(follow).delete(follow),
        )
        .route("/api/v1/schools/{school}/notifications", get(notices))
        .route(
            "/api/v1/schools/{school}/notification-summary",
            get(notification_summary),
        )
        .route(
            "/api/v1/schools/{school}/notifications/{id}/read",
            put(read),
        )
        .route("/api/v1/schools/{school}/cases", get(cases).post(case))
        .route("/api/v1/schools/{school}/cases/{id}", put(resolve))
}
mod hot_posts;
