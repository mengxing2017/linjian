use super::*;
use crate::direct_messages::domain::{ModeratorAccessCommand, ReportsCommand};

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
    response(
        &actor,
        app.dm_moderator_access
            .execute(&actor, ModeratorAccessCommand::ModerationList(None, query))
            .await,
        "direct-message-moderation-conversations",
    )
}

async fn school_moderation_list(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(school): Path<Uuid>,
    HttpQuery(query): HttpQuery<ModerationQuery>,
) -> Result<Response> {
    browser_origin(&headers, &app, &actor)?;
    response(
        &actor,
        app.dm_moderator_access
            .execute(
                &actor,
                ModeratorAccessCommand::ModerationList(Some(school), query),
            )
            .await,
        "direct-message-moderation-conversations",
    )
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
    response(
        &actor,
        app.dm_moderator_access
            .execute(
                &actor,
                ModeratorAccessCommand::ModerationView(
                    None,
                    id,
                    input.decode("direct-message-moderation-views")?,
                ),
            )
            .await,
        "direct-message-moderation-views",
    )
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
    response(
        &actor,
        app.dm_moderator_access
            .execute(
                &actor,
                ModeratorAccessCommand::ModerationView(
                    Some(school),
                    id,
                    input.decode("direct-message-moderation-views")?,
                ),
            )
            .await,
        "direct-message-moderation-views",
    )
}

async fn report(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    response(
        &actor,
        app.dm_reports
            .execute(
                &actor,
                ReportsCommand::Report(input.decode("direct-message-reports")?),
            )
            .await,
        "direct-message-reports",
    )
}

async fn reports(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    response(
        &actor,
        app.dm_reports
            .execute(&actor, ReportsCommand::Reports)
            .await,
        "direct-message-reports",
    )
}

async fn evidence(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    response(
        &actor,
        app.dm_reports
            .execute(&actor, ReportsCommand::Evidence(id))
            .await,
        "direct-message-reports",
    )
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
    response(
        &actor,
        app.dm_reports
            .execute(&actor, ReportsCommand::Resolve(id, input.resolution))
            .await,
        "direct-message-reports",
    )
}
