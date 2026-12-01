use crate::{
    bootstrap::Application,
    business::{Actor, Page, Result},
    http::jsonapi::{ApiResponse, collection},
};
use axum::{
    Router,
    extract::{Path, Query, State},
    routing::get,
};
use uuid::Uuid;

pub fn router() -> Router<Application> {
    Router::new().route("/api/v1/schools/{school}/audit", get(list))
}

async fn list(
    State(application): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(page): Query<Page>,
) -> Result<ApiResponse> {
    let events = application.audit.list(&actor, school, &page).await?;
    Ok(collection("audit-events", events, &page))
}
