use crate::{
    bootstrap::Application,
    business::{Actor, Result},
    http::jsonapi::{ApiResponse, singleton},
};
use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::header,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Upload {
    purpose: String,
    key: Uuid,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "snake_case")]
enum ImageVariant {
    #[default]
    Original,
    Feed,
}
#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Download {
    #[serde(default)]
    variant: ImageVariant,
    #[serde(default)]
    management: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Lease {
    asset_ids: Vec<Uuid>,
}
use uuid::Uuid;
async fn upload(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Query(q): Query<Upload>,
    b: Bytes,
) -> Result<ApiResponse> {
    let value = a
        .media
        .put(&actor, s, &q.purpose, b.to_vec(), q.key)
        .await?;
    Ok(singleton(
        "media",
        value["id"].as_str().unwrap_or_default(),
        value.clone(),
    ))
}
async fn download(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    Query(query): Query<Download>,
) -> Result<Response> {
    let (mime, b) = match query.variant {
        ImageVariant::Original if query.management => a.media.review_image(&actor, s, id).await?,
        ImageVariant::Original => a.media.get(&actor, s, id).await?,
        ImageVariant::Feed => {
            a.media
                .0
                .feed_thumbnail_with_scope(&actor, s, id, query.management)
                .await?
        }
    };
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "private, no-store".into()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        b,
    )
        .into_response())
}
async fn lease(
    State(a): State<Application>,
    actor: Actor,
    Path((s, draft)): Path<(Uuid, Uuid)>,
    input: crate::http::jsonapi::Input,
) -> Result<ApiResponse> {
    let v: Lease = input.decode("media-draft-leases")?;
    Ok(crate::http::jsonapi::resource(
        "media-draft-leases",
        a.media.0.lease(&actor, s, draft, v.asset_ids).await?,
    ))
}
pub fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/schools/{school}/media", post(upload))
        .route(
            "/api/v1/schools/{school}/media-draft-leases/{draft}",
            axum::routing::put(lease),
        )
        .route("/api/v1/schools/{school}/media/{id}", get(download))
        .layer(DefaultBodyLimit::max(
            crate::media::domain::post_image::MAX_UPLOAD_BYTES,
        ))
}

#[cfg(test)]
mod query_tests {
    use super::*;
    #[test]
    fn download_variants_are_explicit_and_bounded() {
        for uri in ["/", "/?variant=original", "/?variant=feed"] {
            assert!(Query::<Download>::try_from_uri(&uri.parse().unwrap()).is_ok());
        }
        for uri in [
            "/?variant=huge",
            "/?width=8192",
            "/?variant=feed&quality=100",
        ] {
            assert!(Query::<Download>::try_from_uri(&uri.parse().unwrap()).is_err());
        }
    }

    #[test]
    fn media_upload_query_accepts_purpose_and_uuid_key() {
        let uri = "/?purpose=post_image&key=01a201bc-0058-7006-9181-9e875955c7e4"
            .parse()
            .unwrap();
        let Query(query) = Query::<Upload>::try_from_uri(&uri).unwrap();
        assert_eq!(query.purpose, "post_image");
        assert_eq!(
            query.key.to_string(),
            "01a201bc-0058-7006-9181-9e875955c7e4"
        );
        for value in ["/?purpose=post_image", "/?purpose=post_image&key=invalid"] {
            assert!(Query::<Upload>::try_from_uri(&value.parse().unwrap()).is_err());
        }
    }
}
