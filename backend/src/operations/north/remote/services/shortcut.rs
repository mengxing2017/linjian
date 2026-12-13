use super::*;

const KIND: &str = "home-shortcut-visibility";

pub(super) async fn list_visibility(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Params(query): Params<CatalogQuery>,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::ListVisibility(query),
        KIND,
    )
    .await
}

pub(super) async fn set_visibility(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::SetVisibility {
            id,
            input: input.decode(KIND)?,
        },
        KIND,
    )
    .await
}
