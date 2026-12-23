use super::*;
use crate::community::domain::content_preference::{
    ContentPreferenceQuery, ContentTarget, SetContentPreference,
};

pub(super) fn reading_resource(kind: &str, value: serde_json::Value) -> ApiResponse {
    resource(
        if value["state"] == "personally_hidden" {
            "personally-hidden-content"
        } else {
            kind
        },
        value,
    )
}
async fn read(
    State(app): State<Application>,
    actor: Actor,
    Path((school, kind, id)): Path<(Uuid, String, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        "content-preferences",
        app.community
            .content_preferences
            .content_preference(&actor, school, target(&kind)?, id)
            .await?,
    ))
}
fn target(kind: &str) -> Result<ContentTarget> {
    match kind {
        "posts" => Ok(ContentTarget::Post),
        "comments" => Ok(ContentTarget::Comment),
        _ => Err(crate::business::Error::NotFound),
    }
}
async fn set(
    State(app): State<Application>,
    actor: Actor,
    Path((school, kind, id)): Path<(Uuid, String, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    let value = input.decode::<SetContentPreference>("content-preferences")?;
    crate::business::require(value.disliked, "PUT 仅支持设置不喜欢，请使用 DELETE 取消")?;
    Ok(resource(
        "content-preferences",
        app.community
            .content_preferences
            .set_content_preference(&actor, school, target(&kind)?, id, true)
            .await?,
    ))
}
async fn remove(
    State(app): State<Application>,
    actor: Actor,
    Path((school, kind, id)): Path<(Uuid, String, Uuid)>,
) -> Result<ApiResponse> {
    app.community
        .content_preferences
        .set_content_preference(&actor, school, target(&kind)?, id, false)
        .await?;
    Ok(completed())
}
async fn list(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(query): Query<ContentPreferenceQuery>,
) -> Result<ApiResponse> {
    let page = query.page;
    Ok(collection(
        "content-preferences",
        app.community
            .content_preferences
            .content_preferences(&actor, school, query.target_type, page.clone())
            .await?,
        &page,
    ))
}
pub fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/schools/{school}/{kind}/{id}/content-preference",
            get(read).put(set).delete(remove),
        )
        .route("/api/v1/schools/{school}/me/content-preferences", get(list))
}
