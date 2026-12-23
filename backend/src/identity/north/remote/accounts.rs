use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/accounts", get(list).post(create))
        .route("/api/v1/accounts/{id}", put(update))
        .route("/api/v1/accounts/{id}/password", post(reset))
        .route("/api/v1/profile", put(profile))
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
