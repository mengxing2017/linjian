use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/miniapp/direct-message-availability",
            get(availability),
        )
        .route(
            "/api/v1/platform/direct-message-settings",
            get(settings).put(change_settings),
        )
        .route(
            "/api/v1/platform/direct-message-moderators",
            get(moderators),
        )
        .route(
            "/api/v1/platform/direct-message-moderators/{account}",
            get(moderator).put(set_moderator),
        )
}

async fn availability(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::Availability,
        "direct-message-availability",
    )
    .await
}

async fn settings(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(app, actor, Operation::Settings, "direct-message-settings").await
}

async fn change_settings(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::ChangeSettings(input.decode("direct-message-settings")?),
        "direct-message-settings",
    )
    .await
}

async fn moderators(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(query): HttpQuery<ModeratorListQuery>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::Moderators(query),
        "direct-message-moderators",
    )
    .await
}

async fn moderator(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(account): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::Moderator(account),
        "direct-message-moderators",
    )
    .await
}

async fn set_moderator(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(account): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::SetModerator(account, input.decode("direct-message-moderators")?),
        "direct-message-moderators",
    )
    .await
}
