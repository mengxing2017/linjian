use crate::bootstrap::Application;
use axum::extract::State;
use serde::Serialize;

#[derive(Serialize)]
struct SystemResponse {
    application: &'static str,
    version: &'static str,
    stage: &'static str,
}

pub async fn system_info(State(app): State<Application>) -> crate::http::jsonapi::ApiResponse {
    let info = app.system.info();
    crate::http::jsonapi::singleton(
        "systems",
        "linjian",
        SystemResponse {
            application: info.application,
            version: info.version,
            stage: info.stage,
        },
    )
}
