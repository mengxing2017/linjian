use crate::{
    bootstrap::Application,
    business::{Actor, Result},
    direct_messages::domain::*,
    http::jsonapi::{Input, resource},
};
use axum::{
    Router,
    extract::{DefaultBodyLimit, Path, Query as HttpQuery, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use serde_json::json;
use uuid::Uuid;

mod moderation;
mod official;
mod peer;
mod settings;

pub fn router() -> Router<Application> {
    Router::new()
        .merge(peer::router())
        .merge(official::router())
        .merge(moderation::router())
        .merge(settings::router())
        .layer(DefaultBodyLimit::max(16 * 1024))
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}

fn browser(headers: &HeaderMap, app: &Application, actor: &Actor) -> Result<()> {
    actor.platform()?;
    browser_origin(headers, app, actor)
}

fn browser_origin(headers: &HeaderMap, app: &Application, actor: &Actor) -> Result<()> {
    if !actor.is_admin_browser() {
        return Err(crate::business::Error::Forbidden);
    }
    let mut origins = headers.clone();
    if !headers.contains_key(header::ORIGIN) {
        if headers
            .get("sec-fetch-site")
            .and_then(|value| value.to_str().ok())
            != Some("same-origin")
            || headers
                .get("x-csrf-token")
                .and_then(|value| value.to_str().ok())
                != Some(actor.csrf.as_str())
        {
            return Err(crate::business::Error::Forbidden);
        }
        let origin = headers
            .get(header::REFERER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| url::Url::parse(value).ok())
            .map(|value| value.origin().ascii_serialization())
            .ok_or(crate::business::Error::Forbidden)?;
        origins.insert(
            header::ORIGIN,
            origin
                .parse()
                .map_err(|_| crate::business::Error::Forbidden)?,
        );
    }
    let origin = crate::identity::north::remote::check_origin(&origins, app)?;
    if actor.login_origin.as_deref() != Some(origin.as_str()) {
        return Err(crate::business::Error::Forbidden);
    }
    Ok(())
}

async fn execute(
    app: Application,
    actor: Actor,
    operation: Operation,
    kind: &str,
) -> Result<Response> {
    let mut value = app.direct_messages.execute(&actor, operation).await?;
    let response = if value.get("items").is_some() && value.get("conversation").is_none() {
        let items = value.as_object_mut().unwrap().remove("items").unwrap();
        resource(kind, items).meta(value)
    } else {
        if value.get("id").is_none() {
            value["id"] = json!(actor.id);
        }
        resource(kind, value)
    };
    let mut response = response.into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, "private, no-store".parse().unwrap());
    Ok(response)
}
