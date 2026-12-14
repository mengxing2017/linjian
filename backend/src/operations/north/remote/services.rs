use super::*;
use crate::business::Page;
use crate::operations::domain::services::*;
use serde::Deserialize;
use serde_json::Value;

mod catalog;
mod icons;
mod management;
mod metrics;
mod reports;
mod shortcut;

use catalog::{catalog, detail, media};
use management::{decision, list, manage_detail, post_options, remove, save};
use metrics::{metric, outcome};
use reports::{
    export, platform_export, platform_read_report, platform_report, read_report, report,
};
use shortcut::{list_visibility, set_visibility};

fn entity(uri: &axum::http::Uri) -> Result<&str> {
    uri.path()
        .split('/')
        .find(|part| *part == "home-shortcuts")
        .ok_or(Error::NotFound)
}
async fn run(
    app: Application,
    actor: Actor,
    scope: Option<Uuid>,
    command: ServiceCommand,
    kind: &str,
) -> Result<ApiResponse> {
    Ok(resource(
        kind,
        app.operations
            .execute(&actor, scope, Command::Services(command))
            .await?,
    ))
}
pub(super) fn router() -> Router<Application> {
    let mut router = Router::new();
    for root in ["/api/v1/platform", "/api/v1/schools/{school}"] {
        let entity = "home-shortcuts";
        router = router
            .route(&format!("{root}/{entity}"), get(list).post(save))
            .route(
                &format!("{root}/{entity}/{{id}}"),
                get(manage_detail).patch(save).delete(remove),
            )
            .route(
                &format!("{root}/{entity}/{{target}}/review/{{action}}"),
                post(decision),
            );
    }
    router
        .route(
            "/api/v1/platform/operation-service-tags",
            get(list_tags).post(save_tag),
        )
        .route(
            "/api/v1/platform/operation-service-tags/{id}",
            axum::routing::patch(save_tag),
        )
        .route(
            "/api/v1/schools/{school}/operation-service-tags",
            get(list_tags),
        )
        .route("/api/v1/service-icons", get(icons::catalog))
        .route("/api/v1/service-icons/v1/{file}", get(icons::image))
        .route("/api/v1/operation-icons/v2/{file}", get(icons::image_v2))
        .route(
            "/api/v1/schools/{school}/home-shortcuts/post-options",
            get(post_options),
        )
        .route("/api/v1/platform/operation-reports", post(platform_report))
        .route(
            "/api/v1/platform/operation-reports/{id}",
            get(platform_read_report),
        )
        .route(
            "/api/v1/platform/operation-reports/{id}/export",
            get(platform_export),
        )
        .route("/api/v1/schools/{school}/operation-services", get(catalog))
        .route(
            "/api/v1/schools/{school}/operation-services/{id}",
            get(detail),
        )
        .route(
            "/api/v1/schools/{school}/operation-services/{id}/media/{asset}",
            get(media),
        )
        .route(
            "/api/v1/schools/{school}/home-shortcut-visibility",
            get(list_visibility),
        )
        .route(
            "/api/v1/schools/{school}/home-shortcut-visibility/{id}",
            axum::routing::patch(set_visibility),
        )
        .route("/api/v1/schools/{school}/operation-events", post(metric))
        .route(
            "/api/v1/schools/{school}/operation-action-events",
            post(outcome),
        )
        .route("/api/v1/schools/{school}/operation-reports", post(report))
        .route(
            "/api/v1/schools/{school}/operation-reports/{id}",
            get(read_report),
        )
        .route(
            "/api/v1/schools/{school}/operation-reports/{id}/export",
            get(export),
        )
}

async fn list_tags(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        scope(&keys)?,
        ServiceCommand::ListTags,
        "operation-service-tags",
    )
    .await
}

async fn save_tag(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    input: Input,
) -> Result<ApiResponse> {
    let id = keys.get("id").map(|_| key(&keys, "id")).transpose()?;
    let input = input.decode::<ServiceTagInput>("operation-service-tags")?;
    run(
        app,
        actor,
        None,
        ServiceCommand::SaveTag { id, input },
        "operation-service-tags",
    )
    .await
}
