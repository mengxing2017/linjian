use super::*;

pub(super) async fn comment_visibility(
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
pub(super) async fn comments(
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
pub(super) async fn all_comments(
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
pub(super) async fn comment(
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
pub(super) async fn delete_comment(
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
