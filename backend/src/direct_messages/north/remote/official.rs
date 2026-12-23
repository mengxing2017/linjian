use super::*;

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
    execute(
        app,
        actor,
        Operation::OfficialList(query),
        "direct-message-conversations",
    )
    .await
}

async fn official_start(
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
        Operation::OfficialStart(input.decode("official-direct-message-contacts")?),
        "official-direct-message-contacts",
    )
    .await
}

async fn official_messages(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::OfficialMessages(id, query),
        "direct-message-timelines",
    )
    .await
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
    execute(
        app,
        actor,
        Operation::OfficialSend(id, input.decode("direct-messages")?),
        "direct-messages",
    )
    .await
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
    execute(
        app,
        actor,
        Operation::OfficialRead(id, input.through_seq),
        "direct-message-read-cursors",
    )
    .await
}

async fn agent(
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
        Operation::GetAgent(id),
        "official-direct-message-agents",
    )
    .await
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
    execute(
        app,
        actor,
        Operation::SetAgent(id, input.decode("official-direct-message-agents")?),
        "official-direct-message-agents",
    )
    .await
}
