use super::*;
use crate::operations::{
    domain::home_entries::{Carousel, Change, Command as EntryCommand, Entry},
    south::port::MediaRequest,
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EntryInput {
    revision: i64,
    item: Entry,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StatusInput {
    revision: i64,
    active: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OrderInput {
    revision: i64,
    item_ids: Vec<Uuid>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CarouselInput {
    revision: i64,
    autoplay: bool,
    interval_seconds: u8,
}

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

async fn change_config(
    app: Application,
    actor: Actor,
    school: Uuid,
    revision: i64,
    change: Change,
) -> Result<ApiResponse> {
    execute(
        app,
        actor,
        school,
        "home-entry-config",
        EntryCommand::Change { revision, change },
    )
    .await
}

async fn create_item(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    let EntryInput { revision, item } = input.decode("home-entry-change")?;
    change_config(app, actor, school, revision, Change::Create(item)).await
}

async fn edit_item(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    let EntryInput { revision, item } = input.decode("home-entry-change")?;
    change_config(app, actor, school, revision, Change::Edit(id, item)).await
}

async fn status(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    let StatusInput { revision, active } = input.decode("home-entry-change")?;
    change_config(app, actor, school, revision, Change::Status(id, active)).await
}

async fn delete_item(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    let Revision { revision } = input.decode("home-entry-change")?;
    change_config(app, actor, school, revision, Change::Delete(id)).await
}

async fn order(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    let OrderInput { revision, item_ids } = input.decode("home-entry-change")?;
    change_config(app, actor, school, revision, Change::Order(item_ids)).await
}

async fn carousel(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    let CarouselInput {
        revision,
        autoplay,
        interval_seconds,
    } = input.decode("home-entry-change")?;
    change_config(
        app,
        actor,
        school,
        revision,
        Change::Carousel(Carousel {
            autoplay,
            interval_seconds,
        }),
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
        .route(
            "/api/v1/schools/{school}/home-entry-config/items",
            post(create_item),
        )
        .route(
            "/api/v1/schools/{school}/home-entry-config/items/{id}",
            axum::routing::patch(edit_item).delete(delete_item),
        )
        .route(
            "/api/v1/schools/{school}/home-entry-config/items/{id}/status",
            post(status),
        )
        .route(
            "/api/v1/schools/{school}/home-entry-config/order",
            axum::routing::put(order),
        )
        .route(
            "/api/v1/schools/{school}/home-entry-config/carousel",
            axum::routing::patch(carousel),
        )
        .route("/api/v1/schools/{school}/home-entry-icons", get(icons))
        .route(
            "/api/v1/schools/{school}/home-entries/{id}/resolve",
            post(resolve),
        )
        .route(
            "/api/v1/schools/{school}/home-entries/{id}/image",
            get(image),
        )
}
