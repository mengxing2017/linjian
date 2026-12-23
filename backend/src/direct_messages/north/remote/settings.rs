use super::*;
use crate::direct_messages::domain::{ModeratorAccessCommand, SettingsCommand};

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
    response(
        &actor,
        app.dm_settings
            .execute(&actor, SettingsCommand::Availability)
            .await,
        "direct-message-availability",
    )
}

async fn settings(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    response(
        &actor,
        app.dm_settings
            .execute(&actor, SettingsCommand::Settings)
            .await,
        "direct-message-settings",
    )
}

async fn change_settings(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    response(
        &actor,
        app.dm_settings
            .execute(
                &actor,
                SettingsCommand::ChangeSettings(input.decode("direct-message-settings")?),
            )
            .await,
        "direct-message-settings",
    )
}

async fn moderators(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(query): HttpQuery<ModeratorListQuery>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    response(
        &actor,
        app.dm_moderator_access
            .execute(&actor, ModeratorAccessCommand::Moderators(query))
            .await,
        "direct-message-moderators",
    )
}

async fn moderator(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(account): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    response(
        &actor,
        app.dm_moderator_access
            .execute(&actor, ModeratorAccessCommand::Moderator(account))
            .await,
        "direct-message-moderators",
    )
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
    response(
        &actor,
        app.dm_moderator_access
            .execute(
                &actor,
                ModeratorAccessCommand::SetModerator(
                    account,
                    input.decode("direct-message-moderators")?,
                ),
            )
            .await,
        "direct-message-moderators",
    )
}
