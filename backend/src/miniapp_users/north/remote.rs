use crate::{
    bootstrap::Application,
    business::{Actor, Result},
    http::jsonapi::{ApiResponse, Input, completed, resource, singleton},
    miniapp_users::domain::*,
};
use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query as Params, State},
    http::header,
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use uuid::Uuid;

mod avatars;
mod management;
mod phone_binding;
mod profile;
mod registration_settings;

pub fn router() -> Router<Application> {
    Router::new()
        .merge(management::router())
        .merge(registration_settings::router())
        .merge(profile::router())
        .merge(phone_binding::router())
        .merge(avatars::router())
        .layer(DefaultBodyLimit::max(5 * 1024 * 1024))
        .layer(axum::middleware::map_response(
            |mut r: Response| async move {
                r.headers_mut().insert(
                    header::CACHE_CONTROL,
                    axum::http::HeaderValue::from_static("private, no-store"),
                );
                r
            },
        ))
        .merge(avatars::public_router())
}
