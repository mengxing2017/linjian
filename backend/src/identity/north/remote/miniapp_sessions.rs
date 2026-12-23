use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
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
        ))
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
    let value = app
        .miniapp_sessions
        .reauthenticate_miniapp_with_code(input, &app.integrations)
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
        .miniapp_sessions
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
    app.miniapp_sessions
        .logout_miniapp(input.decode("sessions")?)
        .await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], completed()).into_response())
}
