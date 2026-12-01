use super::*;

pub(super) async fn cases(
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
pub(super) async fn case(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<crate::community::domain::case::ReportInput>("cases")?;
    Ok(resource("cases", a.community.case(&actor, s, v).await?))
}
pub(super) async fn resolve(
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
