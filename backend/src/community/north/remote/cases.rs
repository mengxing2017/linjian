use super::*;
use crate::community::domain::case::{DispositionInput, ReportQueueQuery};
use axum::http::StatusCode;

pub(super) async fn report_queue(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(query): Query<ReportQueueQuery>,
) -> Result<ApiResponse> {
    Ok(resource(
        "report-queues",
        app.community
            .cases
            .report_queue(&actor, school, query)
            .await?,
    ))
}

pub(super) async fn report_workbench(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        "report-workbench-cases",
        app.community
            .cases
            .report_workbench(&actor, school, id)
            .await?,
    ))
}

pub(super) async fn dispose_report(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    document: Input,
) -> Result<axum::response::Response> {
    use axum::response::IntoResponse;
    let (value, replay) = app
        .community
        .cases
        .dispose_report(
            &actor,
            school,
            id,
            document.decode::<DispositionInput>("case-dispositions")?,
        )
        .await?;
    let mut response = resource("case-dispositions", value).into_response();
    if !replay && response.status() == StatusCode::OK {
        *response.status_mut() = StatusCode::CREATED;
    }
    Ok(response)
}

pub(super) async fn case_detail(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        "cases",
        app.community.cases.case_detail(&actor, school, id).await?,
    ))
}

pub(super) async fn report_comment(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    let input = input.decode::<crate::community::domain::case::CommentReportInput>("cases")?;
    Ok(resource(
        "cases",
        app.community
            .cases
            .report_comment(&actor, school, id, input)
            .await?,
    ))
}

pub(super) async fn cases(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Query(page): Query<Page>,
) -> Result<ApiResponse> {
    Ok(collection(
        "cases",
        a.community.cases.cases(&actor, s, page.clone()).await?,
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
    Ok(resource(
        "cases",
        a.community.cases.case(&actor, s, v).await?,
    ))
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
        a.community.cases.resolve(&actor, s, id, v).await?,
    ))
}
