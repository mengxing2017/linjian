use super::*;
use crate::direct_messages::domain::ConversationsCommand;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/platform/official-direct-message-conversations",
            get(official_list).post(official_start),
        )
        .route(
            "/api/v1/platform/official-direct-message-conversations/{id}/messages",
            get(official_messages).post(official_send),
        )
        .route(
            "/api/v1/platform/official-direct-message-conversations/{id}/read",
            post(official_read),
        )
        .route(
            "/api/v1/platform/official-direct-message-agents/{admin}",
            get(agent).put(set_agent),
        )
}

async fn official_list(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    response(
        &actor,
        app.dm_conversations
            .execute(&actor, ConversationsCommand::OfficialList(query))
            .await,
        "direct-message-conversations",
    )
}

async fn official_start(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    response(
        &actor,
        app.dm_conversations
            .execute(
                &actor,
                ConversationsCommand::OfficialStart(
                    input.decode("official-direct-message-contacts")?,
                ),
            )
            .await,
        "official-direct-message-contacts",
    )
}

async fn official_messages(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    response(
        &actor,
        app.dm_conversations
            .execute(&actor, ConversationsCommand::OfficialMessages(id, query))
            .await,
        "direct-message-timelines",
    )
}

async fn official_send(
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
        app.dm_conversations
            .execute(
                &actor,
                ConversationsCommand::OfficialSend(id, input.decode("direct-messages")?),
            )
            .await,
        "direct-messages",
    )
}

async fn official_read(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    let input: MarkRead = input.decode("direct-message-read-cursors")?;
    response(
        &actor,
        app.dm_conversations
            .execute(
                &actor,
                ConversationsCommand::OfficialRead(id, input.through_seq),
            )
            .await,
        "direct-message-read-cursors",
    )
}

async fn agent(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    response(
        &actor,
        app.dm_conversations
            .execute(&actor, ConversationsCommand::GetAgent(id))
            .await,
        "official-direct-message-agents",
    )
}

async fn set_agent(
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
        app.dm_conversations
            .execute(
                &actor,
                ConversationsCommand::SetAgent(id, input.decode("official-direct-message-agents")?),
            )
            .await,
        "official-direct-message-agents",
    )
}
