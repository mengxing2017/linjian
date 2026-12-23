use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/miniapp/profile/phone-binding",
            get(phone_binding).delete(revoke_phone),
        )
        .route("/api/v1/miniapp/profile/phone-bindings", post(bind_phone))
}

async fn phone_binding(State(a): State<Application>, actor: Actor) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-phone-bindings",
        a.phone_bindings.current(&actor).await?,
    ))
}

async fn bind_phone(
    State(a): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-phone-bindings",
        a.phone_bindings
            .bind(&actor, input.decode("miniapp-phone-bindings")?)
            .await?,
    ))
}

async fn revoke_phone(
    State(a): State<Application>,
    actor: Actor,
    Params(input): Params<phone::RevokePhoneInput>,
) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-phone-bindings",
        a.phone_bindings.revoke(&actor, input.revision).await?,
    ))
}
