use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/schools/{school}/verification-applications",
            get(school_list),
        )
        .route(
            "/api/v1/schools/{school}/verification-applications/{id}",
            get(school_detail),
        )
        .route(
            "/api/v1/schools/{school}/verification-applications/{id}/student-number",
            get(school_number),
        )
        .route(
            "/api/v1/schools/{school}/verification-applications/{id}/materials/{material}",
            get(school_preview),
        )
        .route(
            "/api/v1/schools/{school}/verification-applications/{id}/decisions",
            post(school_decision),
        )
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SchoolFilters {
    status: Option<String>,
    kind: Option<String>,
    #[serde(rename = "page[number]")]
    page: Option<i64>,
}

async fn school_list(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(filters): Query<SchoolFilters>,
) -> Result<ApiResponse> {
    let page = Page {
        page: filters.page,
        kind: filters.kind,
        status: filters.status,
        ..Default::default()
    };
    let items = app
        .verification_applications
        .school_list(&actor, school, &page)
        .await?;
    Ok(collection(APPLICATION, items, &page))
}

async fn school_detail(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        APPLICATION,
        app.verification_applications
            .school_detail(&actor, school, id)
            .await?,
    ))
}

async fn school_number(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        "verification-student-numbers",
        app.verification_applications
            .school_student_number(&actor, school, id)
            .await?,
    ))
}

async fn school_preview(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id, material)): Path<(Uuid, Uuid, Uuid)>,
) -> Result<impl IntoResponse> {
    Ok(image(
        app.verification_applications
            .school_preview(&actor, school, id, material)
            .await?,
    ))
}

async fn school_decision(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        APPLICATION,
        app.verification_applications
            .school_decision(&actor, school, id, input.decode("verification-decisions")?)
            .await?,
    ))
}
