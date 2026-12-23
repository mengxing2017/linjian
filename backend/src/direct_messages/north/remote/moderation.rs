use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/platform/direct-message-moderation/conversations",
            get(platform_moderation_list),
        )
        .route(
            "/api/v1/platform/direct-message-moderation/conversations/{id}/view",
            post(platform_moderation_view),
        )
        .route(
            "/api/v1/schools/{school}/direct-message-moderation/conversations",
            get(school_moderation_list),
        )
        .route(
            "/api/v1/schools/{school}/direct-message-moderation/conversations/{id}/view",
            post(school_moderation_view),
        )
        .route("/api/v1/miniapp/direct-message-reports", post(report))
        .route("/api/v1/platform/direct-message-reports", get(reports))
        .route(
            "/api/v1/platform/direct-message-reports/{id}",
            get(evidence).put(resolve),
        )
}

async fn platform_moderation_list(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(query): HttpQuery<ModerationQuery>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::ModerationList(None, query),
        "direct-message-moderation-conversations",
    )
    .await
}

async fn school_moderation_list(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(school): Path<Uuid>,
    HttpQuery(query): HttpQuery<ModerationQuery>,
) -> Result<Response> {
    browser_origin(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::ModerationList(Some(school), query),
        "direct-message-moderation-conversations",
    )
    .await
}

async fn platform_moderation_view(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::ModerationView(None, id, input.decode("direct-message-moderation-views")?),
        "direct-message-moderation-views",
    )
    .await
}

async fn school_moderation_view(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path((school, id)): Path<(Uuid, Uuid)>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser_origin(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::ModerationView(
            Some(school),
            id,
            input.decode("direct-message-moderation-views")?,
        ),
        "direct-message-moderation-views",
    )
    .await
}

async fn report(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::Report(input.decode("direct-message-reports")?),
        "direct-message-reports",
    )
    .await
}

async fn reports(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(app, actor, Operation::Reports, "direct-message-reports").await
}

async fn evidence(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::Evidence(id),
        "direct-message-reports",
    )
    .await
}

async fn resolve(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    let input: Resolution = input.decode("direct-message-report-resolutions")?;
    execute(
        app,
        actor,
        Operation::Resolve(id, input.resolution),
        "direct-message-reports",
    )
    .await
}
