use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/miniapp/avatar-assets", post(upload))
        .route("/api/v1/miniapp/avatar-assets/{id}", get(avatar))
        .route("/api/v1/miniapp/default-avatars", get(default_avatars))
}

async fn upload(State(a): State<Application>, actor: Actor, b: Bytes) -> Result<ApiResponse> {
    let id = a
        .miniapp_users
        .upload(&actor, b.to_vec(), a.options.files.clone())
        .await?;
    Ok(singleton(
        "miniapp-avatar-assets",
        id,
        serde_json::json!({"url":format!("/api/v1/miniapp/avatar-assets/{id}")}),
    ))
}

async fn avatar(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<Response> {
    let (mime, bytes) = a
        .miniapp_users
        .avatar(&actor, id, a.options.files.clone())
        .await?;
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        bytes,
    )
        .into_response())
}

async fn default_avatar(
    State(app): State<Application>,
    Path(key): Path<String>,
) -> Result<Response> {
    let bytes = app.media.default_avatar(&key)?;
    Ok((
        [
            (header::CONTENT_TYPE, "image/png"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
        ],
        bytes,
    )
        .into_response())
}

async fn default_avatars(State(app): State<Application>) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-default-avatars",
        app.media.default_avatars()?,
    ))
}

pub(super) fn public_router() -> Router<Application> {
    Router::new().route(
        "/api/v1/miniapp/default-avatar-assets/{key}",
        get(default_avatar),
    )
}
