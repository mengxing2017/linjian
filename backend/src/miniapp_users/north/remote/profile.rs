use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new().route("/api/v1/miniapp/profile", get(profile).put(edit_profile))
}

async fn profile(State(a): State<Application>, actor: Actor) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-profiles",
        a.miniapp_users.own(&actor).await?,
    ))
}

async fn edit_profile(State(a): State<Application>, actor: Actor, v: Input) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-profiles",
        a.miniapp_users
            .profile(&actor, v.decode("miniapp-profiles")?)
            .await?,
    ))
}
