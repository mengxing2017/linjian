use super::*;
use crate::operations::{domain::home_entries::Command as EntryCommand, south::port::MediaRequest};

async fn execute(
    app: Application,
    actor: Actor,
    school: Uuid,
    kind: &str,
    command: EntryCommand,
) -> Result<ApiResponse> {
    Ok(resource(
        kind,
        app.operations
            .execute(&actor, Some(school), Command::HomeEntries(command))
            .await?,
    ))
}

async fn read(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
) -> Result<ApiResponse> {
    execute(app, actor, school, "home-entry-config", EntryCommand::Read).await
}
async fn publish(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    execute(
        app,
        actor,
        school,
        "home-entry-config",
        EntryCommand::Publish(input.decode("home-entry-config")?),
    )
    .await
}
async fn preview(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    execute(
        app,
        actor,
        school,
        "home-entry-preview",
        EntryCommand::Preview(input.decode("home-entry-preview")?),
    )
    .await
}
async fn icons(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
) -> Result<ApiResponse> {
    execute(app, actor, school, "home-entry-icons", EntryCommand::Icons).await
}
async fn targets(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
) -> Result<ApiResponse> {
    execute(
        app,
        actor,
        school,
        "home-entry-targets",
        EntryCommand::Targets,
    )
    .await
}
async fn resolve(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    let revision: Revision = input.decode("home-entry-resolve")?;
    execute(
        app,
        actor,
        school,
        "home-entry-resolve",
        EntryCommand::Resolve {
            id,
            revision: revision.revision,
        },
    )
    .await
}
async fn image(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    Params(revision): Params<Revision>,
) -> Result<Response> {
    binary(
        app.operations
            .download(
                &actor,
                school,
                MediaRequest::HomeEntry {
                    id,
                    revision: revision.revision,
                },
            )
            .await?,
    )
}

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/schools/{school}/home-entry-config",
            get(read).put(publish),
        )
        .route(
            "/api/v1/schools/{school}/home-entry-config/preview",
            post(preview),
        )
        .route("/api/v1/schools/{school}/home-entry-icons", get(icons))
        .route("/api/v1/schools/{school}/home-entry-targets", get(targets))
        .route(
            "/api/v1/schools/{school}/home-entries/{id}/resolve",
            post(resolve),
        )
        .route(
            "/api/v1/schools/{school}/home-entries/{id}/image",
            get(image),
        )
}
