use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/schools/{school}/feedback",
            get(feedback_list).post(submit),
        )
        .route(
            "/api/v1/schools/{school}/feedback/{id}",
            get(feedback_get).delete(feedback_delete),
        )
        .route(
            "/api/v1/schools/{school}/feedback/{id}/images/{media}",
            get(feedback_media),
        )
}

async fn feedback_list(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Params(q): Params<Query>,
) -> Result<ApiResponse> {
    let page = q.page();
    let v = a
        .operation_feedback
        .execute(
            &actor,
            Some(s),
            crate::operations::domain::FeedbackCommand::List(q),
        )
        .await?;
    Ok(collection(
        "feedback",
        serde_json::from_value(v).map_err(|_| Error::Unavailable)?,
        &page,
    ))
}

async fn feedback_get(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        "feedback",
        a.operation_feedback
            .execute(
                &actor,
                Some(s),
                crate::operations::domain::FeedbackCommand::Get(id),
            )
            .await?,
    ))
}

async fn feedback_delete(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    a.operation_feedback
        .execute(
            &actor,
            Some(s),
            crate::operations::domain::FeedbackCommand::Delete {
                id,
                revision: input.decode::<Revision>("feedback")?.revision,
            },
        )
        .await?;
    Ok(completed())
}

async fn submit(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    connect: Option<axum::Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    input: Input,
) -> Result<ApiResponse> {
    let trusted = std::env::var("LINJIAN_TRUSTED_PROXY_IPS")
        .unwrap_or_default()
        .split(',')
        .filter_map(|s| s.trim().parse().ok())
        .collect::<Vec<_>>();
    let ip = client_ip(
        connect.map(|c| c.0.0.ip()),
        headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()),
        &trusted,
    )
    .map(|ip| ip.to_string());
    Ok(resource(
        "feedback",
        a.operation_feedback
            .execute(
                &actor,
                Some(s),
                crate::operations::domain::FeedbackCommand::Submit {
                    input: input.decode("feedback")?,
                    ip,
                },
            )
            .await?,
    ))
}

async fn feedback_media(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id, media)): Path<(Uuid, Uuid, Uuid)>,
) -> Result<Response> {
    binary(a.operation_feedback.image(&actor, s, id, media).await?)
}
