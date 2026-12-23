use super::*;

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
    execute(
        app,
        actor,
        Operation::Relationships(school, query),
        "direct-message-relationships",
    )
    .await
}

async fn relationship(
    State(app): State<Application>,
    actor: Actor,
    Path((school, target)): Path<(Uuid, Uuid)>,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::Relationship(school, target),
        "direct-message-relationships",
    )
    .await
}

async fn list(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::List(query),
        "direct-message-conversations",
    )
    .await
}

async fn create(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    let input: CreatePeer = input.decode("direct-message-conversations")?;
    execute(
        app,
        actor,
        Operation::Create(input.target_account_id),
        "direct-message-conversations",
    )
    .await
}

async fn messages(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::Messages(id, query),
        "direct-message-timelines",
    )
    .await
}

async fn send(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::Send(id, input.decode("direct-messages")?),
        "direct-messages",
    )
    .await
}

async fn read(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    let input: MarkRead = input.decode("direct-message-read-cursors")?;
    execute(
        app,
        actor,
        Operation::Read(id, input.through_seq),
        "direct-message-read-cursors",
    )
    .await
}

async fn preferences(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    let input: Preferences = input.decode("direct-message-preferences")?;
    execute(
        app,
        actor,
        Operation::Preferences(id, input.muted),
        "direct-message-preferences",
    )
    .await
}

async fn summary(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    execute(app, actor, Operation::Summary, "direct-message-summaries").await
}

async fn block(
    State(app): State<Application>,
    actor: Actor,
    Path((school, target)): Path<(Uuid, Uuid)>,
    HttpQuery(_): HttpQuery<Empty>,
    body: axum::body::Bytes,
) -> Result<Response> {
    crate::business::require(body.is_empty(), "私信屏蔽不接受请求体")?;
    execute(
        app,
        actor,
        Operation::Block(school, target, true),
        "direct-message-relationships",
    )
    .await
}

async fn unblock(
    State(app): State<Application>,
    actor: Actor,
    Path((school, target)): Path<(Uuid, Uuid)>,
    HttpQuery(_): HttpQuery<Empty>,
    body: axum::body::Bytes,
) -> Result<Response> {
    crate::business::require(body.is_empty(), "私信屏蔽不接受请求体")?;
    execute(
        app,
        actor,
        Operation::Block(school, target, false),
        "direct-message-relationships",
    )
    .await
}
