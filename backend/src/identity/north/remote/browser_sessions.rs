use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .merge(
            Router::new()
                .route("/api/v1/auth/sessions", post(login))
                .route("/api/v1/auth/admin-login-captchas", post(issue_captcha))
                .layer(axum::extract::DefaultBodyLimit::max(4096))
                .layer(axum::middleware::map_response(private_auth_response)),
        )
        .route("/api/v1/auth/session", get(session).delete(logout))
}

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
        .browser_sessions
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
        .browser_sessions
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
    a.browser_sessions.logout(&actor).await?;
    Ok((
        [(
            header::SET_COOKIE,
            cookie("", !a.options.insecure_local_auth, 0),
        )],
        completed(),
    )
        .into_response())
}
