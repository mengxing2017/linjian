use super::*;
use crate::direct_messages::domain::{ConversationsCommand, RelationshipsCommand};

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/schools/{school}/relationships", get(relationships))
        .route(
            "/api/v1/schools/{school}/relationships/{target}",
            get(relationship),
        )
        .route(
            "/api/v1/schools/{school}/direct-message-blocks/{target}",
            put(block).delete(unblock),
        )
        .route(
            "/api/v1/miniapp/direct-message-conversations",
            get(list).post(create),
        )
        .route(
            "/api/v1/miniapp/direct-message-conversations/{id}/messages",
            get(messages).post(send),
        )
        .route(
            "/api/v1/miniapp/direct-message-conversations/{id}/read",
            post(read),
        )
        .route(
            "/api/v1/miniapp/direct-message-conversations/{id}/preferences",
            put(preferences),
        )
        .route("/api/v1/miniapp/direct-message-summary", get(summary))
}

async fn relationships(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    response(
        &actor,
        app.dm_relationships
            .execute(&actor, RelationshipsCommand::Relationships(school, query))
            .await,
        "direct-message-relationships",
    )
}

async fn relationship(
    State(app): State<Application>,
    actor: Actor,
    Path((school, target)): Path<(Uuid, Uuid)>,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    response(
        &actor,
        app.dm_relationships
            .execute(&actor, RelationshipsCommand::Relationship(school, target))
            .await,
        "direct-message-relationships",
    )
}

async fn list(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    response(
        &actor,
        app.dm_conversations
            .execute(&actor, ConversationsCommand::List(query))
            .await,
        "direct-message-conversations",
    )
}

async fn create(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    let input: CreatePeer = input.decode("direct-message-conversations")?;
    response(
        &actor,
        app.dm_conversations
            .execute(
                &actor,
                ConversationsCommand::Create(input.target_account_id),
            )
            .await,
        "direct-message-conversations",
    )
}

async fn messages(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    response(
        &actor,
        app.dm_conversations
            .execute(&actor, ConversationsCommand::Messages(id, query))
            .await,
        "direct-message-timelines",
    )
}

async fn send(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    response(
        &actor,
        app.dm_conversations
            .execute(
                &actor,
                ConversationsCommand::Send(id, input.decode("direct-messages")?),
            )
            .await,
        "direct-messages",
    )
}

async fn read(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    let input: MarkRead = input.decode("direct-message-read-cursors")?;
    response(
        &actor,
        app.dm_conversations
            .execute(&actor, ConversationsCommand::Read(id, input.through_seq))
            .await,
        "direct-message-read-cursors",
    )
}

async fn preferences(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    let input: Preferences = input.decode("direct-message-preferences")?;
    response(
        &actor,
        app.dm_conversations
            .execute(&actor, ConversationsCommand::Preferences(id, input.muted))
            .await,
        "direct-message-preferences",
    )
}

async fn summary(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    response(
        &actor,
        app.dm_conversations
            .execute(&actor, ConversationsCommand::Summary)
            .await,
        "direct-message-summaries",
    )
}

async fn block(
    State(app): State<Application>,
    actor: Actor,
    Path((school, target)): Path<(Uuid, Uuid)>,
    HttpQuery(_): HttpQuery<Empty>,
    body: axum::body::Bytes,
) -> Result<Response> {
    crate::business::require(body.is_empty(), "私信屏蔽不接受请求体")?;
    response(
        &actor,
        app.dm_relationships
            .execute(&actor, RelationshipsCommand::Block(school, target, true))
            .await,
        "direct-message-relationships",
    )
}

async fn unblock(
    State(app): State<Application>,
    actor: Actor,
    Path((school, target)): Path<(Uuid, Uuid)>,
    HttpQuery(_): HttpQuery<Empty>,
    body: axum::body::Bytes,
) -> Result<Response> {
    crate::business::require(body.is_empty(), "私信屏蔽不接受请求体")?;
    response(
        &actor,
        app.dm_relationships
            .execute(&actor, RelationshipsCommand::Block(school, target, false))
            .await,
        "direct-message-relationships",
    )
}
