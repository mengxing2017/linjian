use super::*;

pub(super) async fn set_status(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    input: Input,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        scope(&keys)?,
        ServiceCommand::SetShortcutStatus {
            id: key(&keys, "id")?,
            input: input.decode("home-shortcuts")?,
        },
        "home-shortcuts",
    )
    .await
}
