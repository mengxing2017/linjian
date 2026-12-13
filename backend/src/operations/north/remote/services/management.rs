use super::*;

#[derive(Deserialize)]
pub(super) struct PostOptionsQuery {
    #[serde(default)]
    search: String,
    selected: Option<Uuid>,
}

pub(super) async fn post_options(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    Params(query): Params<PostOptionsQuery>,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        scope(&keys)?,
        ServiceCommand::PostOptions {
            search: query.search,
            selected: query.selected,
        },
        "home-shortcut-post-options",
    )
    .await
}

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
    Path(keys): Keys,
    input: Input,
) -> Result<ApiResponse> {
    let request: DecisionRequest = input.decode("operation-entry-reviews")?;
    run(
        app,
        actor,
        scope(&keys)?,
        ServiceCommand::TargetDecision {
            id: request.version_id,
            input: DecisionInput {
                entry_id: key(&keys, "target")?,
                entry_revision: request.revision,
                revision: request.version_revision,
                decision: keys.get("action").cloned().ok_or(Error::NotFound)?,
                reason: request.reason,
            },
        },
        "operation-entry-reviews",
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
