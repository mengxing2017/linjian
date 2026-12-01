use crate::{
    bootstrap::Application,
    business::{Actor, Error, Result},
    http::jsonapi::{ApiResponse, resource},
    schools::{north::artwork::Service, south::adapter::postgres::Repository},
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
use uuid::Uuid;

fn service(application: &Application) -> Service {
    Service(Repository(application.pool.clone()))
}
fn binary((mime, bytes): (String, Vec<u8>)) -> Response {
    (
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "private, no-store".into()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        bytes,
    )
        .into_response()
}
#[derive(Deserialize)]
struct ArtworkQuery {
    context: Option<String>,
    usage: Option<String>,
    #[serde(flatten)]
    page: crate::business::Page,
}
impl ArtworkQuery {
    fn context(&self) -> Result<&str> {
        self.context
            .as_deref()
            .ok_or_else(|| Error::Invalid("请选择素材权限范围".into()))
    }
}
async fn upload(
    State(application): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(query): Query<ArtworkQuery>,
    bytes: Bytes,
) -> Result<ApiResponse> {
    Ok(resource(
        "resource-artwork",
        service(&application)
            .upload_with_usage(
                &actor,
                Some(school),
                bytes.to_vec(),
                application.options.files.clone(),
                query.context()?,
                query.usage.as_deref(),
            )
            .await?,
    ))
}
async fn list(
    State(application): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(query): Query<ArtworkQuery>,
) -> Result<ApiResponse> {
    Ok(crate::http::jsonapi::collection(
        "resource-artwork",
        service(&application)
            .list_scoped(&actor, Some(school), query.page.clone(), query.context()?)
            .await?,
        &query.page,
    ))
}
async fn artwork(
    State(application): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    Query(query): Query<ArtworkQuery>,
) -> Result<Response> {
    Ok(binary(
        service(&application)
            .media_scoped(
                &actor,
                Some(school),
                id,
                false,
                application.options.files.clone(),
                query.context()?,
            )
            .await?,
    ))
}
async fn platform_upload(
    State(application): State<Application>,
    actor: Actor,
    Query(query): Query<ArtworkQuery>,
    bytes: Bytes,
) -> Result<ApiResponse> {
    Ok(resource(
        "resource-artwork",
        service(&application)
            .upload_with_usage(
                &actor,
                None,
                bytes.to_vec(),
                application.options.files.clone(),
                "operation.banner.create",
                query.usage.as_deref(),
            )
            .await?,
    ))
}
async fn platform_list(
    State(application): State<Application>,
    actor: Actor,
    Query(query): Query<ArtworkQuery>,
) -> Result<ApiResponse> {
    Ok(crate::http::jsonapi::collection(
        "resource-artwork",
        service(&application)
            .list_scoped(&actor, None, query.page.clone(), "operation.banner.read")
            .await?,
        &query.page,
    ))
}
async fn platform_artwork(
    State(application): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<Response> {
    Ok(binary(
        service(&application)
            .media(&actor, None, id, false, application.options.files.clone())
            .await?,
    ))
}
async fn prepare_contact_qr(
    State(application): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource(
        "resource-artwork",
        service(&application)
            .prepare_contact_qr(&actor, id, application.options.files.clone())
            .await?,
    ))
}
async fn published(
    State(application): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<Response> {
    Ok(binary(
        service(&application)
            .media(
                &actor,
                Some(school),
                id,
                true,
                application.options.files.clone(),
            )
            .await?,
    ))
}
pub fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/schools/{school}/resource-artwork",
            get(list).post(upload),
        )
        .route(
            "/api/v1/schools/{school}/resource-artwork/{id}",
            get(artwork),
        )
        .route(
            "/api/v1/platform/resource-artwork",
            get(platform_list).post(platform_upload),
        )
        .route(
            "/api/v1/platform/resource-artwork/{id}",
            get(platform_artwork),
        )
        .route(
            "/api/v1/platform/resource-artwork/{id}/contact-qr-validation",
            post(prepare_contact_qr),
        )
        .route(
            "/api/v1/schools/{school}/operation-media/{id}",
            get(published),
        )
        .layer(DefaultBodyLimit::max(5 * 1024 * 1024))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn artwork_query_parses_pagination() {
        for path in [
            "/api/v1/schools/01a201bc-0058-7006-9181-9e875955c7e4/resource-artwork",
            "/api/v1/platform/resource-artwork",
        ] {
            let uri =
                format!("{path}?page[number]=1&page[size]=30&context=operation.qrcode.create")
                    .parse()
                    .unwrap();
            let Query(query) = Query::<ArtworkQuery>::try_from_uri(&uri).unwrap();
            assert_eq!(query.context.as_deref(), Some("operation.qrcode.create"));
            assert_eq!(query.page.page, Some(1));
            assert_eq!(query.page.page_size, Some(30));
            assert_eq!(query.page.bounds().unwrap(), (30, 0));
        }
    }

    #[test]
    fn artwork_query_defaults_pagination() {
        for value in ["/", "/?context=operation.qrcode.create"] {
            let uri = value.parse().unwrap();
            let Query(query) = Query::<ArtworkQuery>::try_from_uri(&uri).unwrap();
            assert_eq!(query.page.bounds().unwrap(), (30, 0));
        }
    }

    #[test]
    fn artwork_query_rejects_invalid_values() {
        for query in [
            "page[number]=abc",
            "page[size]=1.5",
            "mine=invalid",
            "page[number]=1&page[number]=2",
        ] {
            let uri = format!("/?context=operation.qrcode.create&{query}")
                .parse()
                .unwrap();
            assert!(
                Query::<ArtworkQuery>::try_from_uri(&uri).is_err(),
                "{query}"
            );
        }
    }
}
