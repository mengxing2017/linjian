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

fn client_address(
    connect: Option<axum::Extension<ConnectInfo<SocketAddr>>>,
    headers: &HeaderMap,
) -> String {
    let trusted = std::env::var("LINJIAN_TRUSTED_PROXY_IPS")
        .unwrap_or_default()
        .split(',')
        .filter_map(|value| value.trim().parse().ok())
        .collect::<Vec<_>>();
    crate::operations::domain::client_ip(
        connect.map(|value| value.0.0.ip()),
        headers
            .get("x-forwarded-for")
            .and_then(|value| value.to_str().ok()),
        &trusted,
    )
    .map(|value| value.to_string())
    .unwrap_or_else(|| "unknown-peer".into())
}

async fn issue_captcha(
    State(app): State<Application>,
    connect: Option<axum::Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    input: Input,
) -> Result<Response> {
    let origin = check_origin(&headers, &app)?;
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Empty {}
    input.decode::<Empty>("admin-login-captchas")?;
    let value = app
        .identity
        .issue_captcha(&origin, &client_address(connect, &headers))
        .await?;
    let id = value["id"].as_str().ok_or(Error::Unavailable)?.to_owned();
    let mut attributes = value;
    attributes
        .as_object_mut()
        .ok_or(Error::Unavailable)?
        .remove("id");
    Ok(singleton("admin-login-captchas", id, attributes).into_response())
}

async fn private_auth_response(mut response: Response) -> Response {
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        "no-store".parse().expect("static cache policy"),
    );
    response
}
impl FromRequestParts<Application> for Actor {
    type Rejection = Error;
    async fn from_request_parts(parts: &mut Parts, state: &Application) -> Result<Self> {
        let (token, kind) = credentials(&parts.headers)?;
        let mut actor = crate::http::home_reads::stage(
            parts.uri.path(),
            "authenticate",
            state.identity.authenticate(token, kind),
        )
        .await?;
        let segments: Vec<_> = parts
            .uri
            .path()
            .trim_start_matches('/')
            .split('/')
            .collect();
        if segments.get(0..3) == Some(&["api", "v1", "schools"][..])
            && let Some(id) = segments.get(3).and_then(|id| id.parse::<Uuid>().ok())
        {
            let entity = segments.len() == 4;
            let artwork = segments.get(4) == Some(&"resource-artwork");
            let statistics = segments.get(4) == Some(&"statistics");
            if !(actor.is_admin_browser()
                && actor.platform_admin
                && (entity || artwork || statistics))
            {
                crate::http::home_reads::stage(
                    parts.uri.path(),
                    "school_guard",
                    state.schools.require_active(id),
                )
                .await?;
            }
        }
        actor.request_id = parts
            .headers
            .get("x-request-id")
            .and_then(|x| x.to_str().ok())
            .unwrap_or("")
            .chars()
            .take(64)
            .collect();
        if actor.is_admin_browser() && !matches!(parts.method.as_str(), "GET" | "HEAD" | "OPTIONS")
        {
            let origin = check_origin(&parts.headers, state)?;
            if actor.login_origin.as_deref() != Some(origin.as_str()) {
                return Err(Error::Forbidden);
            }
            if parts
                .headers
                .get("x-csrf-token")
                .and_then(|v| v.to_str().ok())
                != Some(actor.csrf.as_str())
            {
                return Err(Error::Forbidden);
            }
        }
        Ok(actor)
    }
}
fn credentials(headers: &HeaderMap) -> Result<(&str, SessionKind)> {
    let mut cookies = headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|value| value.trim().strip_prefix("linjian_session="));
    let cookie = cookies.next();
    if cookies.next().is_some() || headers.get_all(header::AUTHORIZATION).iter().count() > 1 {
        return Err(Error::Unauthorized);
    }
    if let Some(value) = headers.get(header::AUTHORIZATION) {
        if cookie.is_some() {
            return Err(Error::Unauthorized);
        }
        let token = value
            .to_str()
            .ok()
            .and_then(|value| value.strip_prefix("Bearer "))
            .filter(|token| !token.is_empty() && !token.chars().any(char::is_whitespace))
            .ok_or(Error::Unauthorized)?;
        Ok((token, SessionKind::Miniapp))
    } else {
        Ok((
            cookie
                .filter(|token| !token.is_empty())
                .ok_or(Error::Unauthorized)?,
            SessionKind::AdminBrowser,
        ))
    }
}

pub fn check_origin(h: &HeaderMap, a: &Application) -> Result<String> {
    if h.get_all(header::ORIGIN).iter().count() != 1 {
        return Err(Error::Forbidden);
    }
    let origin = h
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .ok_or(Error::Forbidden)?;
    if !a
        .options
        .endpoints
        .allows_admin(origin, a.options.insecure_local_auth)
    {
        return Err(Error::Forbidden);
    }
    crate::config::origins::CanonicalOrigin::parse(origin, a.options.insecure_local_auth)
        .map(|origin| origin.as_str().to_owned())
        .map_err(|_| Error::Forbidden)
}

pub fn cookie(token: &str, secure: bool, max_age: u32) -> String {
    format!(
        "linjian_session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{}",
        if secure { "; Secure" } else { "" }
    )
}
async fn login(
    State(a): State<Application>,
    connect: Option<axum::Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    input_document: Input,
) -> Result<Response> {
    let input = input_document.decode::<Login>("sessions")?;
    let origin = check_origin(&headers, &a)?;
    let (t, user) = a
        .identity
        .login(input, &origin, &client_address(connect, &headers))
        .await?;
    let c = cookie(&t, !a.options.insecure_local_auth, 28800);
    Ok((
        [
            (header::SET_COOKIE, c),
            (header::CACHE_CONTROL, "no-store".into()),
        ],
        singleton("sessions", "current", json!({"user":user,"csrf":user.csrf})),
    )
        .into_response())
}
fn miniapp_only(headers: &HeaderMap) -> Result<()> {
    if headers.contains_key(header::ORIGIN) || headers.contains_key(header::COOKIE) {
        return Err(Error::Forbidden);
    }
    Ok(())
}
async fn reauthenticate_miniapp(
    State(app): State<Application>,
    headers: HeaderMap,
    input: Input,
) -> Result<Response> {
    miniapp_only(&headers)?;
    let input: crate::identity::domain::miniapp::Reauthenticate = input.decode("sessions")?;
    crate::identity::domain::miniapp::validate_secret(&input.refresh_token)?;
    let (app_id, openid) = app
        .integrations
        .wechat_identity(&crate::business::text(&input.code, 1, 256)?)
        .await?;
    let value = app
        .identity
        .reauthenticate_miniapp(input, &app_id, &openid)
        .await?;
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        singleton("sessions", "current", value),
    )
        .into_response())
}
async fn refresh_miniapp(
    State(app): State<Application>,
    headers: HeaderMap,
    input: Input,
) -> Result<Response> {
    miniapp_only(&headers)?;
    let value = app
        .identity
        .refresh_miniapp(input.decode("sessions")?)
        .await?;
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        singleton("sessions", "current", value),
    )
        .into_response())
}
async fn logout_miniapp(
    State(app): State<Application>,
    headers: HeaderMap,
    input: Input,
) -> Result<Response> {
    miniapp_only(&headers)?;
    app.identity
        .logout_miniapp(input.decode("sessions")?)
        .await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], completed()).into_response())
}
async fn session(State(_a): State<Application>, actor: Actor) -> impl IntoResponse {
    (
        [(header::CACHE_CONTROL, "no-store")],
        singleton(
            "sessions",
            "current",
            json!({"user":actor,"csrf":actor.csrf}),
        ),
    )
}
async fn logout(State(a): State<Application>, actor: Actor) -> Result<Response> {
    if !actor.is_admin_browser() {
        return Err(Error::Forbidden);
    }
    a.identity.logout(&actor).await?;
    Ok((
        [(
            header::SET_COOKIE,
            cookie("", !a.options.insecure_local_auth, 0),
        )],
        completed(),
    )
        .into_response())
}
async fn list(State(a): State<Application>, actor: Actor) -> Result<ApiResponse> {
    Ok(resource("accounts", a.identity.list(&actor).await?))
}
async fn create(
    State(a): State<Application>,
    actor: Actor,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<NewAccount>("accounts")?;
    Ok(resource("accounts", a.identity.create(&actor, v).await?))
}
async fn create_platform_admin(
    State(app): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<impl IntoResponse> {
    let input = input.decode::<NewAccount>("accounts")?;
    let created = app.identity.create_platform_admin(&actor, input).await?;
    Ok((StatusCode::CREATED, resource("accounts", created)))
}
async fn delete_platform_admin(
    State(app): State<Application>,
    actor: Actor,
    Path(target): Path<Uuid>,
) -> Result<ApiResponse> {
    app.identity.delete_platform_admin(&actor, target).await?;
    Ok(completed())
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PlatformAdminStatus {
    active: bool,
}

async fn set_platform_admin_status(
    State(app): State<Application>,
    actor: Actor,
    Path(target): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    let status = input.decode::<PlatformAdminStatus>("accounts")?;
    app.identity
        .set_platform_admin_active(&actor, target, status.active)
        .await?;
    Ok(completed())
}
async fn update(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<AccountUpdate>("accounts")?;
    a.identity.update(&actor, id, v).await?;
    Ok(completed())
}
async fn reset(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<ResetPassword>("accounts")?;
    a.identity.reset(&actor, id, &v.password).await?;
    Ok(completed())
}
async fn profile(
    State(a): State<Application>,
    actor: Actor,
    input_document: Input,
) -> Result<ApiResponse> {
    let v = input_document.decode::<Value>("accounts")?;
    Ok(singleton(
        "accounts",
        actor.id,
        a.identity
            .profile(&actor, v["display_name"].as_str().unwrap_or(""))
            .await?,
    ))
}
pub fn router() -> Router<Application> {
    let miniapp = Router::new()
        .route("/api/v1/auth/miniapp/refresh", post(refresh_miniapp))
        .route(
            "/api/v1/auth/miniapp/reauthenticate",
            post(reauthenticate_miniapp),
        )
        .route("/api/v1/auth/miniapp/logout", post(logout_miniapp))
        .layer(axum::extract::DefaultBodyLimit::max(16_384))
        .layer(axum::middleware::map_response(
            |mut response: Response| async move {
                response
                    .headers_mut()
                    .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
                response
            },
        ));
    Router::new()
        .merge(miniapp)
        .merge(
            Router::new()
                .route("/api/v1/auth/sessions", post(login))
                .route("/api/v1/auth/admin-login-captchas", post(issue_captcha))
                .layer(axum::extract::DefaultBodyLimit::max(4096))
                .layer(axum::middleware::map_response(private_auth_response)),
        )
        .route("/api/v1/auth/session", get(session).delete(logout))
        .route("/api/v1/accounts", get(list).post(create))
        .route("/api/v1/platform-admins", post(create_platform_admin))
        .route(
            "/api/v1/platform-admins/{id}",
            delete(delete_platform_admin),
        )
        .route(
            "/api/v1/platform-admins/{id}/status",
            put(set_platform_admin_status),
        )
        .route("/api/v1/accounts/{id}", put(update))
        .route("/api/v1/accounts/{id}/password", post(reset))
        .route("/api/v1/profile", put(profile))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credentials_do_not_downgrade_or_mix_identities() {
        let mut headers = HeaderMap::new();
        headers.insert(header::COOKIE, "linjian_session=valid".parse().unwrap());
        assert_eq!(credentials(&headers).unwrap().1, SessionKind::AdminBrowser);
        headers.insert(header::AUTHORIZATION, "Basic invalid".parse().unwrap());
        assert!(credentials(&headers).is_err());
        headers.insert(header::AUTHORIZATION, "Bearer token".parse().unwrap());
        assert!(credentials(&headers).is_err());
        headers.remove(header::COOKIE);
        assert_eq!(
            credentials(&headers).unwrap(),
            ("token", SessionKind::Miniapp)
        );
        headers.append(header::AUTHORIZATION, "Bearer other".parse().unwrap());
        assert!(credentials(&headers).is_err());
    }
}
pub mod lifecycle;
