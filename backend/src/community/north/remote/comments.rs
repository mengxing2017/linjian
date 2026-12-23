use super::*;

pub(super) async fn comment_like(
    State(app): State<Application>,
    actor: Actor,
    Path((school, comment)): Path<(Uuid, Uuid)>,
    method: axum::http::Method,
) -> Result<ApiResponse> {
    let state = app
        .community
        .comments
        .set_comment_like(&actor, school, comment, method == axum::http::Method::PUT)
        .await?;
    Ok(resource("comment-like-states", state))
}

pub(super) async fn comment_visibility(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<crate::community::domain::SetCommentVisibility>("comments")?;
    Ok(resource(
        "comments",
        a.community
            .comments
            .comment_visibility(&actor, s, id, v)
            .await?,
    ))
}
pub(super) async fn comments(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    Query(p): Query<Page>,
) -> Result<ApiResponse> {
    Ok(collection(
        "comments",
        a.community
            .comments
            .comments(&actor, s, Some(id), p.clone())
            .await?,
        &p,
    ))
}
pub(super) async fn all_comments(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Query(p): Query<Page>,
) -> Result<ApiResponse> {
    Ok(collection(
        "comments",
        a.community
            .comments
            .comments(&actor, s, None, p.clone())
            .await?,
        &p,
    ))
}
pub(super) async fn comment(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<CommentInput>("comments")?;
    let result = a
        .community
        .comments
        .create_comment(&actor, s, id, v)
        .await?;
    Ok(resource("comments", result))
}
pub(super) async fn delete_comment(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<crate::community::domain::DeleteComment>("comments")?;
    a.community
        .comments
        .delete_comment_with_reason(&actor, s, id, v.revision, v.reason)
        .await?;
    Ok(completed())
}

pub(super) async fn comment_detail(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        "comments",
        app.community
            .comments
            .comment_detail(&actor, school, id)
            .await?,
    ))
}

pub(super) async fn comment_threads(
    State(app): State<Application>,
    actor: Actor,
    Path((school, post)): Path<(Uuid, Uuid)>,
    Query(page): Query<Page>,
) -> Result<ApiResponse> {
    Ok(collection(
        "comment-threads",
        app.community
            .comments
            .comment_threads(&actor, school, post, page.clone())
            .await?,
        &page,
    ))
}
pub(super) async fn comment_replies(
    State(app): State<Application>,
    actor: Actor,
    Path((school, root)): Path<(Uuid, Uuid)>,
    Query(page): Query<Page>,
) -> Result<ApiResponse> {
    Ok(collection(
        "comments",
        app.community
            .comments
            .comment_replies(&actor, school, root, page.clone())
            .await?,
        &page,
    ))
}
pub(super) async fn comment_context(
    State(app): State<Application>,
    actor: Actor,
    Path((school, post, target)): Path<(Uuid, Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(super::content_preferences::reading_resource(
        "comment-contexts",
        app.community
            .comments
            .comment_context(&actor, school, post, target)
            .await?,
    ))
}
