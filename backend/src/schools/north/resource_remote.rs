use crate::{
    bootstrap::Application,
    business::{Actor, Result},
    http::jsonapi::{ApiResponse, Input, resource},
    schools::{
        north::resources::Service,
        south::{adapter::postgres::Repository, port::resources::Command},
    },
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
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Confirmation {
    preview_id: Uuid,
    digest: String,
}

fn service(a: &Application) -> Service {
    Service(Repository(a.pool.clone()))
}
fn binary((mime, b): (String, Vec<u8>)) -> Response {
    (
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "private, no-store".into()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        b,
    )
        .into_response()
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct QrInput {
    url: String,
}
#[derive(Deserialize)]
struct ArtworkQuery {
    context: Option<String>,
    usage: Option<String>,
    #[serde(flatten)]
    page: crate::business::Page,
}
macro_rules! scope_handlers {
    ($pre:ident,$con:ident,$up:ident,$list:ident,$get:ident,$qr:ident,$scope:expr,$path:ty,$binding:pat) => {
        async fn $pre(
            State(a): State<Application>,
            actor: Actor,
            Path($binding): Path<$path>,
            input: Input,
        ) -> Result<ApiResponse> {
            Ok(resource(
                "resource-previews",
                service(&a)
                    .command(
                        &actor,
                        $scope,
                        Command::Preview(input.decode("resource-previews")?),
                    )
                    .await?,
            ))
        }
        async fn $con(
            State(a): State<Application>,
            actor: Actor,
            Path($binding): Path<$path>,
            input: Input,
        ) -> Result<ApiResponse> {
            let c: Confirmation = input.decode("resource-publications")?;
            Ok(resource(
                "resources",
                service(&a)
                    .command(
                        &actor,
                        $scope,
                        Command::Confirm {
                            preview_id: c.preview_id,
                            digest: c.digest,
                        },
                    )
                    .await?,
            ))
        }
        async fn $up(
            State(a): State<Application>,
            actor: Actor,
            Path($binding): Path<$path>,
            Query(query): Query<ArtworkQuery>,
            bytes: Bytes,
        ) -> Result<ApiResponse> {
            Ok(resource(
                "resource-artwork",
                service(&a)
                    .upload_with_usage(
                        &actor,
                        $scope,
                        bytes.to_vec(),
                        a.options.files.clone(),
                        query.context.as_deref().unwrap_or("resource.school.write"),
                        query.usage.as_deref(),
                    )
                    .await?,
            ))
        }
        async fn $list(
            State(a): State<Application>,
            actor: Actor,
            Path($binding): Path<$path>,
            Query(query): Query<ArtworkQuery>,
        ) -> Result<ApiResponse> {
            Ok(crate::http::jsonapi::collection(
                "resource-artwork",
                service(&a)
                    .list_scoped(
                        &actor,
                        $scope,
                        query.page.clone(),
                        query.context.as_deref().unwrap_or("resource.school.read"),
                    )
                    .await?,
                &query.page,
            ))
        }
        async fn $qr(
            State(a): State<Application>,
            actor: Actor,
            Path($binding): Path<$path>,
            input: Input,
        ) -> Result<ApiResponse> {
            let v: QrInput = input.decode("resource-qrcodes")?;
            Ok(resource(
                "resource-artwork",
                service(&a)
                    .qr(&actor, $scope, &v.url, a.options.files.clone())
                    .await?,
            ))
        }
    };
}
scope_handlers!(preview, confirm, upload, list, unused, qr, Some(s), Uuid, s);
// Platform routes do not have a school path parameter.
async fn platform_preview(
    State(a): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        "resource-previews",
        service(&a)
            .command(
                &actor,
                None,
                Command::Preview(input.decode("resource-previews")?),
            )
            .await?,
    ))
}
async fn platform_confirm(
    State(a): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<ApiResponse> {
    let c: Confirmation = input.decode("resource-publications")?;
    Ok(resource(
        "resources",
        service(&a)
            .command(
                &actor,
                None,
                Command::Confirm {
                    preview_id: c.preview_id,
                    digest: c.digest,
                },
            )
            .await?,
    ))
}
async fn platform_upload(
    State(a): State<Application>,
    actor: Actor,
    Query(query): Query<ArtworkQuery>,
    bytes: Bytes,
) -> Result<ApiResponse> {
    Ok(resource(
        "resource-artwork",
        service(&a)
            .upload_with_usage(
                &actor,
                None,
                bytes.to_vec(),
                a.options.files.clone(),
                "resource.school.write",
                query.usage.as_deref(),
            )
            .await?,
    ))
}
async fn prepare_contact_qr(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource(
        "resource-artwork",
        service(&a)
            .prepare_contact_qr(&actor, id, a.options.files.clone())
            .await?,
    ))
}
async fn platform_list(
    State(a): State<Application>,
    actor: Actor,
    Query(page): Query<crate::business::Page>,
) -> Result<ApiResponse> {
    Ok(crate::http::jsonapi::collection(
        "resource-artwork",
        service(&a).list(&actor, None, page.clone()).await?,
        &page,
    ))
}
async fn platform_qr(
    State(a): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<ApiResponse> {
    let v: QrInput = input.decode("resource-qrcodes")?;
    Ok(resource(
        "resource-artwork",
        service(&a)
            .qr(&actor, None, &v.url, a.options.files.clone())
            .await?,
    ))
}
async fn artwork(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    Query(query): Query<ArtworkQuery>,
) -> Result<Response> {
    Ok(binary(
        service(&a)
            .media_scoped(
                &actor,
                Some(s),
                id,
                false,
                a.options.files.clone(),
                query.context.as_deref().unwrap_or("resource.school.read"),
            )
            .await?,
    ))
}
async fn platform_artwork(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<Response> {
    Ok(binary(
        service(&a)
            .media(&actor, None, id, false, a.options.files.clone())
            .await?,
    ))
}
async fn published(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<Response> {
    Ok(binary(
        service(&a)
            .media(&actor, Some(s), id, true, a.options.files.clone())
            .await?,
    ))
}
pub fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/schools/{school}/resource-previews", post(preview))
        .route(
            "/api/v1/schools/{school}/resource-publications",
            post(confirm),
        )
        .route("/api/v1/platform/resource-previews", post(platform_preview))
        .route(
            "/api/v1/platform/resource-publications",
            post(platform_confirm),
        )
        .route(
            "/api/v1/schools/{school}/resource-artwork",
            get(list).post(upload),
        )
        .route(
            "/api/v1/schools/{school}/resource-artwork/{id}",
            get(artwork),
        )
        .route("/api/v1/schools/{school}/resource-qrcodes", post(qr))
        .route(
            "/api/v1/platform/resource-artwork",
            get(platform_list).post(platform_upload),
        )
        .route(
            "/api/v1/platform/resource-artwork/{id}",
            get(platform_artwork),
        )
        .route("/api/v1/platform/resource-qrcodes", post(platform_qr))
        .route(
            "/api/v1/platform/resource-artwork/{id}/contact-qr-validation",
            post(prepare_contact_qr),
        )
        .route(
            "/api/v1/schools/{school}/resource-media/{id}",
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
