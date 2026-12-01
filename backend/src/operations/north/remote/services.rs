use super::*;
use crate::business::Page;
use crate::operations::domain::services::*;
use serde::Deserialize;
use serde_json::Value;

mod catalog;
mod management;
mod marketing;
mod metrics;
mod reports;
mod shortcut;

use catalog::{catalog, detail, draft_preview, media, platform_draft_preview, preview, resolve};
use management::{decision, list, manage_detail, options, remove, save};
use marketing::{marketing, marketing_event, marketing_setting, marketing_settings};
use metrics::{metric, outcome};
use reports::{
    export, platform_export, platform_read_report, platform_report, read_report, report,
};
use shortcut::{batch, overlay, reset};

fn entity(uri: &axum::http::Uri) -> Result<&str> {
    uri.path()
        .split('/')
        .find(|part| {
            matches!(
                *part,
                "home-shortcuts"
                    | "operation-service-categories"
                    | "operation-service-targets"
                    | "operation-partners"
                    | "operation-cooperations"
                    | "marketing-slots"
            )
        })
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
        router = router.route(
            &format!("{root}/operation-service-target-options"),
            get(options),
        );
        for entity in [
            "home-shortcuts",
            "operation-service-categories",
            "operation-service-targets",
            "operation-partners",
            "operation-cooperations",
            "marketing-slots",
        ] {
            router = router
                .route(&format!("{root}/{entity}"), get(list).post(save))
                .route(
                    &format!("{root}/{entity}/{{id}}"),
                    get(manage_detail).patch(save).delete(remove),
                );
        }
    }
    router
        .route(
            "/api/v1/platform/home-shortcuts/preview",
            post(platform_draft_preview),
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
        .route(
            "/api/v1/platform/operation-service-targets/{target}/{action}",
            post(decision),
        )
        .route("/api/v1/schools/{school}/operation-services", get(catalog))
        .route(
            "/api/v1/schools/{school}/operation-services/{id}",
            get(detail),
        )
        .route(
            "/api/v1/schools/{school}/operation-services/{id}/resolve",
            get(resolve),
        )
        .route(
            "/api/v1/schools/{school}/operation-services/{id}/media/{asset}",
            get(media),
        )
        .route(
            "/api/v1/schools/{school}/home-shortcuts/preview",
            get(preview).post(draft_preview),
        )
        .route(
            "/api/v1/schools/{school}/home-shortcut-overrides/{id}",
            axum::routing::patch(overlay).delete(reset),
        )
        .route("/api/v1/schools/{school}/home-shortcuts/order", post(batch))
        .route(
            "/api/v1/schools/{school}/home-shortcuts/batch-status",
            post(batch),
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
        .route("/api/v1/schools/{school}/marketing", get(marketing))
        .route(
            "/api/v1/schools/{school}/marketing-settings",
            get(marketing_settings),
        )
        .route(
            "/api/v1/schools/{school}/marketing-events",
            post(marketing_event),
        )
        .route(
            "/api/v1/schools/{school}/marketing/{id}",
            axum::routing::patch(marketing_setting),
        )
}
