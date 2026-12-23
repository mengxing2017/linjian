use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new().route(
        "/api/v1/platform/miniapp-registration-settings",
        get(registration_settings).put(update_registration_settings),
    )
}

async fn registration_settings(
    State(app): State<Application>,
    actor: Actor,
) -> Result<ApiResponse> {
    Ok(singleton(
        "miniapp-registration-settings",
        "current",
        app.registration_settings.read(&actor).await?,
    ))
}

async fn update_registration_settings(
    State(app): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<ApiResponse> {
    Ok(singleton(
        "miniapp-registration-settings",
        "current",
        app.registration_settings
            .update(
                &actor,
                input.decode::<registration::RegistrationSettingsInput>(
                    "miniapp-registration-settings",
                )?,
            )
            .await?,
    ))
}
