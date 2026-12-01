use super::*;

pub(super) async fn metric(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::Metric(input.decode("operation-events")?),
        "operation-events",
    )
    .await
}
pub(super) async fn outcome(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::Outcome(input.decode("operation-action-events")?),
        "operation-action-events",
    )
    .await
}
