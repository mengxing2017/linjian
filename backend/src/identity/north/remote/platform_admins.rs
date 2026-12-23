use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/platform-admins", post(create_platform_admin))
        .route(
            "/api/v1/platform-admins/{id}",
            delete(delete_platform_admin),
        )
        .route(
            "/api/v1/platform-admins/{id}/status",
            put(set_platform_admin_status),
        )
}

async fn create_platform_admin(
    State(app): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<impl IntoResponse> {
    let input = input.decode::<NewAccount>("accounts")?;
    let created = app
        .managed_accounts
        .create_platform_admin(&actor, input)
        .await?;
    Ok((StatusCode::CREATED, resource("accounts", created)))
}

async fn delete_platform_admin(
    State(app): State<Application>,
    actor: Actor,
    Path(target): Path<Uuid>,
) -> Result<ApiResponse> {
    app.managed_accounts
        .delete_platform_admin(&actor, target)
        .await?;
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
    app.managed_accounts
        .set_platform_admin_active(&actor, target, status.active)
        .await?;
    Ok(completed())
}
