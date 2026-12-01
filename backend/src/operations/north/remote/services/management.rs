use super::*;

pub(super) async fn list(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    OriginalUri(uri): OriginalUri,
    Params(query): Params<CatalogQuery>,
) -> Result<ApiResponse> {
    let entity = entity(&uri)?;
    run(
        app,
        actor,
        scope(&keys)?,
        ServiceCommand::ManageList {
            entity: entity.into(),
            query,
        },
        entity,
    )
    .await
}
pub(super) async fn manage_detail(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    OriginalUri(uri): OriginalUri,
) -> Result<ApiResponse> {
    let entity = entity(&uri)?;
    run(
        app,
        actor,
        scope(&keys)?,
        ServiceCommand::ManageDetail {
            entity: entity.into(),
            id: key(&keys, "id")?,
        },
        entity,
    )
    .await
}
pub(super) async fn options(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        scope(&keys)?,
        ServiceCommand::Options,
        "operation-service-target-options",
    )
    .await
}
pub(super) async fn save(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    OriginalUri(uri): OriginalUri,
    input: Input,
) -> Result<ApiResponse> {
    let entity = entity(&uri)?;
    run(
        app,
        actor,
        scope(&keys)?,
        ServiceCommand::Save {
            entity: entity.into(),
            id: keys.get("id").map(|_| key(&keys, "id")).transpose()?,
            input: input.decode::<Value>(entity)?,
        },
        entity,
    )
    .await
}
pub(super) async fn remove(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    OriginalUri(uri): OriginalUri,
    input: Input,
) -> Result<ApiResponse> {
    let entity = entity(&uri)?;
    app.operations
        .execute(
            &actor,
            scope(&keys)?,
            Command::Services(ServiceCommand::Delete {
                entity: entity.into(),
                id: key(&keys, "id")?,
                revision: input.decode::<Revision>(entity)?.revision,
            }),
        )
        .await?;
    Ok(completed())
}
pub(super) async fn decision(
    State(app): State<Application>,
    actor: Actor,
    Path((target, action)): Path<(Uuid, String)>,
    input: Input,
) -> Result<ApiResponse> {
    let request: DecisionRequest = input.decode("operation-target-reviews")?;
    run(
        app,
        actor,
        None,
        ServiceCommand::TargetDecision {
            id: request.version_id,
            input: DecisionInput {
                target_id: Some(target),
                target_revision: Some(request.revision),
                revision: request.version_revision,
                decision: action,
                reason: request.reason,
            },
        },
        "operation-target-reviews",
    )
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DecisionRequest {
    revision: i64,
    version_id: Uuid,
    version_revision: i64,
    reason: String,
}
