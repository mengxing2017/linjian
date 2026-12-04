use super::*;
use crate::community::domain::content_preference::ContentTarget;
use axum::{
    http::header,
    response::{IntoResponse, Response},
};
async fn post_avatar(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<Response> {
    read(app, actor, school, ContentTarget::Post, id).await
}
async fn comment_avatar(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<Response> {
    read(app, actor, school, ContentTarget::Comment, id).await
}
async fn read(
    app: Application,
    actor: Actor,
    school: Uuid,
    target: ContentTarget,
    id: Uuid,
) -> Result<Response> {
    let (mime, bytes) = app
        .community_avatars
        .author_avatar(&actor, school, target, id)
        .await?;
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
            (header::CACHE_CONTROL, "private, no-store".into()),
        ],
        bytes,
    )
        .into_response())
}
pub fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/schools/{school}/posts/{id}/author-avatar",
            get(post_avatar),
        )
        .route(
            "/api/v1/schools/{school}/comments/{id}/author-avatar",
            get(comment_avatar),
        )
}
