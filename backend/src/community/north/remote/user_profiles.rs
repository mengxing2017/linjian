use super::*;
use crate::community::domain::user_profile::{ProfileList, SetProfilePreferences};
use axum::{
    http::{HeaderValue, header},
    middleware,
    response::{IntoResponse, Response},
    routing::patch,
};
use serde::Deserialize;

async fn profile(
    State(app): State<Application>,
    actor: Actor,
    Path((school, user)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    let profile = app
        .community
        .user_profiles
        .user_profile(&actor, school, user)
        .await?;
    let calculated_at = profile.calculated_at;
    let meta = serde_json::json!({"calculated_at":calculated_at,"verification_badges":profile.verification_badges});
    Ok(resource("community-user-profiles", profile).meta(meta))
}
async fn list(
    State(app): State<Application>,
    actor: Actor,
    Path((school, user, kind)): Path<(Uuid, Uuid, String)>,
    Query(mut page): Query<Page>,
) -> Result<ApiResponse> {
    let (kind, resource_kind) = match kind.as_str() {
        "posts" => (ProfileList::Posts, "post-summaries"),
        "comments" => (ProfileList::Comments, "community-user-comments"),
        "liked-posts" => (ProfileList::Likes, "post-summaries"),
        "following" => (ProfileList::Following, "community-user-relations"),
        "followers" => (ProfileList::Followers, "community-user-relations"),
        _ => return Err(crate::business::Error::NotFound),
    };
    page.page_size = Some(page.page_size.unwrap_or(20));
    let rows = app
        .community
        .user_profiles
        .user_profile_list(&actor, school, user, kind, page.clone())
        .await?;
    Ok(collection(resource_kind, rows, &page))
}
async fn preferences(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    let input = input.decode::<SetProfilePreferences>("community-profile-preferences")?;
    Ok(resource(
        "community-user-profiles",
        app.community
            .user_profiles
            .set_profile_preferences(&actor, school, input)
            .await?,
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AvatarQuery {
    v: String,
}
async fn avatar(
    State(app): State<Application>,
    actor: Actor,
    Path((school, user)): Path<(Uuid, Uuid)>,
    Query(query): Query<AvatarQuery>,
) -> Result<Response> {
    let (mime, bytes) = app
        .community_avatars
        .user_avatar(&actor, school, user, &query.v)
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
pub fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/schools/{school}/community-users/me/preferences",
            patch(preferences),
        )
        .route(
            "/api/v1/schools/{school}/community-users/{user}",
            get(profile),
        )
        .route(
            "/api/v1/schools/{school}/community-users/{user}/avatar",
            get(avatar),
        )
        .route(
            "/api/v1/schools/{school}/community-users/{user}/{kind}",
            get(list),
        )
        .layer(middleware::map_response(
            |mut response: Response| async move {
                response.headers_mut().insert(
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("private, no-store"),
                );
                response
            },
        ))
}
