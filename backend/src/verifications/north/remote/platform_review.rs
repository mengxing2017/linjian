use super::*;
use crate::http::jsonapi::completed;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/platform/verification-applications",
            get(platform_list),
        )
        .route(
            "/api/v1/platform/verification-applications/{id}",
            get(detail),
        )
        .route(
            "/api/v1/platform/verification-applications/{id}/student-number",
            get(student_number),
        )
        .route(
            "/api/v1/platform/verification-applications/{id}/decisions",
            post(decide),
        )
        .route(
            "/api/v1/platform/verification-qualifications/{id}/revocations",
            post(revoke),
        )
        .route("/api/v1/platform/verification-materials/{id}", get(preview))
}

async fn detail(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource(
        APPLICATION,
        app.verification_applications
            .platform_detail(&actor, id)
            .await?,
    ))
}

async fn student_number(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource(
        "verification-student-numbers",
        app.verification_applications
            .platform_student_number(&actor, id)
            .await?,
    ))
}

async fn decide(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    actor.platform()?;
    Ok(resource(
        APPLICATION,
        app.verification_applications
            .platform_decision(&actor, id, input.decode("verification-decisions")?)
            .await?,
    ))
}

#[derive(Deserialize)]
struct Revocation {
    reason: String,
}

async fn revoke(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    actor.platform()?;
    let request: Revocation = input.decode("verification-revocations")?;
    app.verification_qualifications
        .platform_revoke(&actor, id, &request.reason)
        .await?;
    Ok(completed())
}

async fn preview(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse> {
    Ok(image(
        app.verification_applications
            .platform_preview(&actor, id)
            .await?,
    ))
}

#[derive(Deserialize)]
struct PlatformFilters {
    school_id: Option<Uuid>,
    kind: Option<String>,
    status: Option<String>,
    #[serde(rename = "page[number]")]
    page: Option<i64>,
}

async fn platform_list(
    State(app): State<Application>,
    actor: Actor,
    Query(filters): Query<PlatformFilters>,
) -> Result<ApiResponse> {
    let page = Page {
        page: filters.page,
        kind: filters.kind,
        status: filters.status,
        ..Default::default()
    };
    Ok(collection(
        APPLICATION,
        app.verification_applications
            .platform_list(&actor, filters.school_id, &page)
            .await?,
        &page,
    ))
}
