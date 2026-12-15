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
