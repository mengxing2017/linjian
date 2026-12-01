use axum::{Json, extract::State, http::StatusCode};
use serde::Serialize;

use crate::bootstrap::Application;

#[derive(Serialize)]
pub struct HealthResponse {
    status: &'static str,
}

pub async fn liveness() -> Json<HealthResponse> {
    Json(HealthResponse { status: "ok" })
}

pub async fn readiness(State(app): State<Application>) -> (StatusCode, Json<HealthResponse>) {
    if app.system.ready().await {
        (StatusCode::OK, Json(HealthResponse { status: "ready" }))
    } else {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(HealthResponse {
                status: "unavailable",
            }),
        )
    }
}
