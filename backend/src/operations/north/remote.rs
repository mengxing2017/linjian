use crate::{
    bootstrap::Application,
    business::{Actor, Error, Result, Revision},
    http::jsonapi::{ApiResponse, Input, collection, completed, resource},
    operations::{domain::*, south::port::Command},
};
use axum::{
    Router,
    extract::{ConnectInfo, OriginalUri, Path, Query as Params, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use std::{collections::HashMap, net::SocketAddr};
use uuid::Uuid;
type Keys = Path<HashMap<String, String>>;
mod home_entries;
mod home_popups;
mod services;

mod customer;
mod display;
mod feedback;
mod resources;

pub fn router() -> Router<Application> {
    Router::new()
        .merge(resources::router())
        .merge(customer::router())
        .merge(feedback::router())
        .merge(display::router())
        .merge(services::router())
        .merge(home_entries::router())
        .merge(home_popups::router())
}

fn key(p: &HashMap<String, String>, k: &str) -> Result<Uuid> {
    p.get(k).and_then(|v| v.parse().ok()).ok_or(Error::NotFound)
}

fn scope(p: &HashMap<String, String>) -> Result<Option<Uuid>> {
    p.get("school").map(|_| key(p, "school")).transpose()
}

fn binary(v: crate::operations::domain::Media) -> Result<Response> {
    Ok((
        [
            (header::CONTENT_TYPE, v.mime),
            (header::CACHE_CONTROL, "private, no-store".into()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        v.bytes,
    )
        .into_response())
}
