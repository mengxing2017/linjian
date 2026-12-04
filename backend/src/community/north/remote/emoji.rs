use crate::{
    bootstrap::Application,
    business::{Actor, Result, require},
    community::domain::emoji::{assets::IMAGES, segments},
    http::jsonapi::{Input, singleton},
};
use axum::{
    Router,
    extract::{Path, State},
    http::{StatusCode, Uri, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Preview {
    content: String,
}

async fn preview(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<Response> {
    actor.authorize(school, "member")?;
    app.schools.require_active(school).await?;
    let value = input.decode::<Preview>("emoji-previews")?;
    require(value.content.chars().count() <= 20000, "预览最多 20000 字")?;
    Ok((
        [(header::CACHE_CONTROL, "private, no-store")],
        singleton(
            "emoji-previews",
            school,
            serde_json::json!({"segments":segments(&value.content)}),
        ),
    )
        .into_response())
}

async fn image(uri: Uri) -> Response {
    if let Some((_, bytes)) = IMAGES.iter().find(|(path, _)| *path == uri.path()) {
        return (
            [
                (header::CONTENT_TYPE, "image/png"),
                (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            *bytes,
        )
            .into_response();
    }
    StatusCode::NOT_FOUND.into_response()
}

async fn notice() -> impl IntoResponse {
    (
        [
            (header::CONTENT_TYPE, "text/plain; charset=utf-8"),
            (header::CACHE_CONTROL, "public, max-age=86400"),
        ],
        concat!(
            include_str!("../../../../assets/emoji/NOTICE.md"),
            "\n",
            include_str!("../../../../assets/emoji/LICENSE-TWEMOJI-GRAPHICS"),
            "\n",
            include_str!("../../../../assets/emoji/LICENSE-EMOJIBASE"),
            "\n",
            include_str!("../../../../assets/emoji/LICENSE-UNICODE")
        ),
    )
}

pub fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/schools/{school}/emoji-previews", post(preview))
        .route("/api/v1/emoji/platform-v1/{hash}/{file}", get(image))
        .route("/api/v1/emoji/NOTICE", get(notice))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn images_only_serve_fixed_assets_with_immutable_urls() {
        assert_eq!(IMAGES.len(), 40);
        for (path, _) in IMAGES {
            let response = image(path.parse().unwrap()).await;
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
        }
        assert_eq!(
            image(
                "/api/v1/emoji/platform-v1/bad/grinning.png"
                    .parse()
                    .unwrap()
            )
            .await
            .status(),
            StatusCode::NOT_FOUND
        );
    }
}
