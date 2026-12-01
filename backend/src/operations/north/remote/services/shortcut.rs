use super::*;

pub(super) async fn overlay(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::Override {
            id,
            input: input.decode("home-shortcut-overrides")?,
        },
        "home-shortcut-overrides",
    )
    .await
}
pub(super) async fn reset(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::Reset {
            id,
            revision: input
                .decode::<Revision>("home-shortcut-overrides")?
                .revision,
        },
        "home-shortcut-overrides",
    )
    .await
}
pub(super) async fn batch(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    OriginalUri(uri): OriginalUri,
    input: Input,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::Batch {
            reorder: uri.path().ends_with("/order"),
            input: input.decode("shortcut-batches")?,
        },
        "shortcut-batches",
    )
    .await
}
