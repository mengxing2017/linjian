use crate::bootstrap::Application;
use crate::business::{Actor, Result};
use crate::http::jsonapi::{ApiResponse, Input, singleton};
use crate::site::domain::SiteSettingsInput;
use axum::{
    Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::Value;

const PUBLIC_CACHE: &str = "public, max-age=30";
const IMMUTABLE_CACHE: &str = "public, max-age=31536000, immutable";
const PRIVATE_CACHE: &str = "private, no-store";

fn cached(response: ApiResponse, value: &'static str) -> Response {
    let mut response = response.into_response();
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static(value),
    );
    response
}

async fn public_read(State(app): State<Application>, headers: HeaderMap) -> Result<Response> {
    let settings = app.site.public().await?;
    let bytes = serde_json::to_vec(&settings).map_err(|_| crate::business::Error::Unavailable)?;
    let etag = format!(
        "\"{}\"",
        crate::media::south::adapter::filesystem::digest(&bytes)
    );
    let mut response = if matches_etag(&headers, &etag) {
        (
            StatusCode::NOT_MODIFIED,
            [(header::CACHE_CONTROL, PUBLIC_CACHE)],
        )
            .into_response()
    } else {
        cached(
            singleton("site-settings", "current", settings),
            PUBLIC_CACHE,
        )
    };
    response.headers_mut().insert(
        header::ETAG,
        etag.parse()
            .map_err(|_| crate::business::Error::Unavailable)?,
    );
    Ok(response)
}

fn matches_etag(headers: &HeaderMap, etag: &str) -> bool {
    headers
        .get(header::IF_NONE_MATCH)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value.split(',').any(|candidate| {
                candidate.trim() == "*" || candidate.trim().trim_start_matches("W/") == etag
            })
        })
}

async fn public_variant(
    State(app): State<Application>,
    Path((hash, variant)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Response> {
    let (mime, bytes) = app.site.logo_variant(&hash, &variant).await?;
    let etag = format!("\"{hash}\"");
    let mut response = if matches_etag(&headers, &etag) {
        StatusCode::NOT_MODIFIED.into_response()
    } else {
        ([(header::CONTENT_TYPE, mime)], bytes).into_response()
    };
    response.headers_mut().insert(
        header::ETAG,
        etag.parse()
            .map_err(|_| crate::business::Error::Unavailable)?,
    );
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static(IMMUTABLE_CACHE),
    );
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    Ok(response)
}

async fn prepare_logo(
    State(app): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<Response> {
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Preparation {
        logo_asset_id: uuid::Uuid,
    }
    let value: Preparation = input.decode("site-logo-preparations")?;
    let prepared = app.site.prepare_logo(&actor, value.logo_asset_id).await?;
    Ok(cached(
        singleton("site-logo-preparations", value.logo_asset_id, prepared),
        PRIVATE_CACHE,
    ))
}

async fn public_background(State(app): State<Application>) -> Result<Response> {
    let (mime, bytes) = app.site.miniapp_login_background().await?;
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, PUBLIC_CACHE.to_owned()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
        ],
        bytes,
    )
        .into_response())
}

async fn public_logo(State(app): State<Application>) -> Result<Response> {
    let (mime, bytes) = app.site.logo().await?;
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, PUBLIC_CACHE.to_owned()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
        ],
        bytes,
    )
        .into_response())
}

async fn admin_read(State(app): State<Application>, actor: Actor) -> Result<Response> {
    Ok(cached(
        singleton("site-settings", "current", app.site.admin(&actor).await?),
        PRIVATE_CACHE,
    ))
}

async fn update(State(app): State<Application>, actor: Actor, input: Input) -> Result<Response> {
    let value: Value = input.decode("site-settings")?;
    let input = SiteSettingsInput::parse(value)?;
    Ok(cached(
        singleton(
            "site-settings",
            "current",
            app.site.update(&actor, input).await?,
        ),
        PRIVATE_CACHE,
    ))
}

pub fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/site-settings", get(public_read))
        .route("/api/v1/site-branding/logo", get(public_logo))
        .route(
            "/api/v1/site-branding/logos/{hash}/{variant}",
            get(public_variant),
        )
        .route(
            "/api/v1/platform/site-logo-preparations",
            post(prepare_logo),
        )
        .route(
            "/api/v1/site-branding/miniapp-login-background",
            get(public_background),
        )
        .route(
            "/api/v1/platform/site-settings",
            get(admin_read).put(update),
        )
}
