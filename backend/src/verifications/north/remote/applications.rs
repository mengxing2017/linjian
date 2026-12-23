use super::*;
use crate::{
    business::Revision, http::jsonapi::completed, verifications::north::local::applications::owner,
};
use axum::{body::Bytes, extract::DefaultBodyLimit};
use serde_json::json;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/miniapp/verifications/policy", get(policy))
        .route(
            "/api/v1/miniapp/verification-materials",
            post(upload).layer(DefaultBodyLimit::max(16 * 1024 * 1024)),
        )
        .route(
            "/api/v1/miniapp/verification-applications",
            get(own_list).post(submit),
        )
        .route(
            "/api/v1/miniapp/verification-applications/{id}",
            get(detail),
        )
        .route(
            "/api/v1/miniapp/verification-applications/{id}/withdrawals",
            post(withdraw),
        )
        .route(
            "/api/v1/miniapp/merchant-verifications/{id}/cancellations",
            post(cancel_merchant),
        )
        .route("/api/v1/miniapp/verification-materials/{id}", get(preview))
}

async fn policy(State(app): State<Application>, actor: Actor) -> Result<ApiResponse> {
    Ok(resource(
        "verification-policies",
        app.verification_applications.policy(&actor)?,
    ))
}

#[derive(Deserialize)]
struct Purpose {
    purpose: String,
}

async fn upload(
    State(app): State<Application>,
    actor: Actor,
    Query(query): Query<Purpose>,
    bytes: Bytes,
) -> Result<ApiResponse> {
    Ok(resource(
        "verification-materials",
        app.verification_applications
            .upload(&actor, &query.purpose, bytes.to_vec())
            .await?,
    ))
}

async fn submit(State(app): State<Application>, actor: Actor, input: Input) -> Result<ApiResponse> {
    owner(&actor)?;
    Ok(resource(
        APPLICATION,
        app.verification_applications
            .submit(&actor, input.decode(APPLICATION)?)
            .await?,
    ))
}

async fn detail(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource(
        APPLICATION,
        app.verification_applications.own_detail(&actor, id).await?,
    ))
}

async fn withdraw(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    let request: Revision = input.decode("verification-withdrawals")?;
    Ok(resource(
        APPLICATION,
        app.verification_applications
            .withdraw(&actor, id, request.revision)
            .await?,
    ))
}

async fn cancel_merchant(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse> {
    app.verification_qualifications
        .cancel_merchant(&actor, id)
        .await?;
    Ok(completed())
}

async fn preview(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse> {
    Ok(image(
        app.verification_applications
            .own_preview(&actor, id)
            .await?,
    ))
}

async fn own_list(
    State(app): State<Application>,
    actor: Actor,
    Query(page): Query<Page>,
) -> Result<ApiResponse> {
    let (items, qualifications) = app.verification_overview.own_list(&actor, &page).await?;
    Ok(collection(APPLICATION, items, &page).meta(json!({"qualifications":qualifications})))
}
