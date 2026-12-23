use super::local::{AccountUpdate, Login, NewAccount, ResetPassword};
use crate::{
    bootstrap::Application,
    business::{Actor, Error, Result, SessionKind},
    http::jsonapi::{ApiResponse, Input, completed, resource, singleton},
};
use axum::{
    Router,
    extract::{ConnectInfo, FromRequestParts, Path, State},
    http::{HeaderMap, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
};
use serde_json::{Value, json};
use std::net::SocketAddr;
use uuid::Uuid;

mod accounts;
mod browser_sessions;
mod miniapp_sessions;
mod platform_admins;
mod request_auth;

pub mod lifecycle;
pub use browser_sessions::cookie;
pub use request_auth::check_origin;

pub fn router() -> Router<Application> {
    Router::new()
        .merge(miniapp_sessions::router())
        .merge(browser_sessions::router())
        .merge(accounts::router())
        .merge(platform_admins::router())
}
