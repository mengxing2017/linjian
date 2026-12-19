use super::local::Service;
use crate::{
    bootstrap::Application,
    business::{Actor, Page, Result, Revision, text},
    http::jsonapi::{ApiResponse, Input, collection, completed, resource},
    verifications::{domain::DecisionScope, south::port::Store},
};
use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderValue, header},
    middleware,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

const APPLICATION: &str = "verification-applications";

#[derive(Deserialize)]
struct Purpose {
    purpose: String,
}

#[derive(Deserialize)]
struct Revocation {
    reason: String,
}

pub fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/miniapp/verifications/policy",
            get(|State(app): State<Application>, actor: Actor| async move {
                Service::owner(&actor)?;
                Ok::<_, crate::business::Error>(resource(
                    "verification-policies",
                    app.verifications.store().policy(),
                ))
            }),
        )
        .route(
            "/api/v1/miniapp/verification-materials",
            post(
                |State(app): State<Application>,
                 actor: Actor,
                 Query(query): Query<Purpose>,
                 bytes: Bytes| async move {
                    let (_, school) = Service::owner(&actor)?;
                    Ok::<_, crate::business::Error>(resource(
                        "verification-materials",
                        app.verifications
                            .store()
                            .upload(&actor, school, &query.purpose, bytes.to_vec())
                            .await?,
                    ))
                },
            )
            .layer(DefaultBodyLimit::max(16 * 1024 * 1024)),
        )
        .route(
            "/api/v1/miniapp/verification-applications",
            get(own_list).post(submit),
        )
        .route(
            "/api/v1/miniapp/verification-applications/{id}",
            get(
                |State(app): State<Application>, actor: Actor, Path(id): Path<Uuid>| async move {
                    Ok::<_, crate::business::Error>(resource(
                        APPLICATION,
                        app.verifications
                            .store()
                            .detail(id, Some(Service::owner(&actor)?))
                            .await?,
                    ))
                },
            ),
        )
        .route(
            "/api/v1/miniapp/verification-applications/{id}/withdrawals",
            post(
                |State(app): State<Application>,
                 actor: Actor,
                 Path(id): Path<Uuid>,
                 input: Input| async move {
                    let request: Revision = input.decode("verification-withdrawals")?;
                    let decision = crate::verifications::domain::Decision {
                        revision: request.revision,
                        decision: String::new(),
                        reason: None,
                    };
                    Ok::<_, crate::business::Error>(resource(
                        APPLICATION,
                        app.verifications
                            .store()
                            .decide(&actor, id, decision, DecisionScope::Owner)
                            .await?,
                    ))
                },
            ),
        )
        .route(
            "/api/v1/miniapp/merchant-verifications/{id}/cancellations",
            post(
                |State(app): State<Application>, actor: Actor, Path(id): Path<Uuid>| async move {
                    let (_, school) = Service::owner(&actor)?;
                    app.verifications
                        .store()
                        .remove(&actor, id, Some(school), None)
                        .await?;
                    Ok::<_, crate::business::Error>(completed())
                },
            ),
        )
        .route(
            "/api/v1/miniapp/verification-materials/{id}",
            get(
                |State(app): State<Application>, actor: Actor, Path(id): Path<Uuid>| async move {
                    Ok::<_, crate::business::Error>(image(
                        app.verifications
                            .store()
                            .preview(id, Some(Service::owner(&actor)?))
                            .await?,
                    ))
                },
            ),
        )
        .route(
            "/api/v1/platform/verification-applications",
            get(platform_list),
        )
        .route(
            "/api/v1/platform/verification-applications/{id}",
            get(
                |State(app): State<Application>, actor: Actor, Path(id): Path<Uuid>| async move {
                    actor.platform()?;
                    Ok::<_, crate::business::Error>(resource(
                        APPLICATION,
                        app.verifications.store().detail(id, None).await?,
                    ))
                },
            ),
        )
        .route(
            "/api/v1/platform/verification-applications/{id}/student-number",
            get(
                |State(app): State<Application>, actor: Actor, Path(id): Path<Uuid>| async move {
                    let value = app.verifications.store().student_number(&actor, id).await?;
                    Ok::<_, crate::business::Error>((
                        [(header::CACHE_CONTROL, "private, no-store")],
                        resource("verification-student-numbers", value),
                    ))
                },
            ),
        )
        .route(
            "/api/v1/platform/verification-applications/{id}/decisions",
            post(
                |State(app): State<Application>,
                 actor: Actor,
                 Path(id): Path<Uuid>,
                 input: Input| async move {
                    actor.platform()?;
                    Ok::<_, crate::business::Error>(resource(
                        APPLICATION,
                        app.verifications
                            .store()
                            .decide(
                                &actor,
                                id,
                                input.decode("verification-decisions")?,
                                DecisionScope::Platform,
                            )
                            .await?,
                    ))
                },
            ),
        )
        .route(
            "/api/v1/platform/verification-qualifications/{id}/revocations",
            post(
                |State(app): State<Application>,
                 actor: Actor,
                 Path(id): Path<Uuid>,
                 input: Input| async move {
                    actor.platform()?;
                    let request: Revocation = input.decode("verification-revocations")?;
                    app.verifications
                        .store()
                        .remove(&actor, id, None, Some(&text(&request.reason, 1, 500)?))
                        .await?;
                    Ok::<_, crate::business::Error>(completed())
                },
            ),
        )
        .route(
            "/api/v1/platform/verification-materials/{id}",
            get(
                |State(app): State<Application>, actor: Actor, Path(id): Path<Uuid>| async move {
                    actor.platform()?;
                    Ok::<_, crate::business::Error>(image(
                        app.verifications.store().preview(id, None).await?,
                    ))
                },
            ),
        )
        .route(
            "/api/v1/schools/{school}/verification-applications",
            get(school_list),
        )
        .route(
            "/api/v1/schools/{school}/verification-applications/{id}",
            get(school_detail),
        )
        .route(
            "/api/v1/schools/{school}/verification-applications/{id}/student-number",
            get(school_number),
        )
        .route(
            "/api/v1/schools/{school}/verification-applications/{id}/materials/{material}",
            get(school_preview),
        )
        .route(
            "/api/v1/schools/{school}/verification-applications/{id}/decisions",
            post(school_decision),
        )
        .layer(middleware::map_response(private_response))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SchoolFilters {
    status: Option<String>,
    kind: Option<String>,
    #[serde(rename = "page[number]")]
    page: Option<i64>,
}

async fn school_list(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(filters): Query<SchoolFilters>,
) -> Result<ApiResponse> {
    let page = Page {
        page: filters.page,
        kind: filters.kind,
        status: filters.status,
        ..Default::default()
    };
    let items = app
        .verifications
        .store()
        .school_list(&actor, school, &page)
        .await?;
    Ok(collection(APPLICATION, items, &page))
}

async fn school_detail(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        APPLICATION,
        app.verifications
            .store()
            .school_detail(&actor, school, id)
            .await?,
    ))
}

async fn school_number(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        "verification-student-numbers",
        app.verifications
            .store()
            .school_student_number(&actor, school, id)
            .await?,
    ))
}

async fn school_preview(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id, material)): Path<(Uuid, Uuid, Uuid)>,
) -> Result<impl IntoResponse> {
    Ok(image(
        app.verifications
            .store()
            .school_preview(&actor, school, id, material)
            .await?,
    ))
}

async fn school_decision(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        APPLICATION,
        app.verifications
            .school_decision(&actor, school, id, input.decode("verification-decisions")?)
            .await?,
    ))
}

async fn private_response(mut response: Response) -> Response {
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    response
}

fn image(bytes: Vec<u8>) -> impl IntoResponse {
    (
        [
            (header::CONTENT_TYPE, "image/png"),
            (header::CACHE_CONTROL, "private, no-store"),
        ],
        bytes,
    )
}

async fn own_list(
    State(app): State<Application>,
    actor: Actor,
    Query(page): Query<Page>,
) -> Result<ApiResponse> {
    let owner = Service::owner(&actor)?;
    let items = app
        .verifications
        .store()
        .list(Some(owner), None, &page)
        .await?;
    let qualifications = app
        .verifications
        .store()
        .qualifications(&actor, owner.1)
        .await?;
    Ok(collection(APPLICATION, items, &page).meta(json!({"qualifications":qualifications})))
}

#[derive(Deserialize)]
struct PlatformFilters {
    school_id: Option<Uuid>,
    kind: Option<String>,
    status: Option<String>,
    #[serde(rename = "page[number]")]
    page: Option<i64>,
}

async fn platform_list(
    State(app): State<Application>,
    actor: Actor,
    Query(filters): Query<PlatformFilters>,
) -> Result<ApiResponse> {
    actor.platform()?;
    let page = Page {
        page: filters.page,
        kind: filters.kind,
        status: filters.status,
        ..Default::default()
    };
    Ok(collection(
        APPLICATION,
        app.verifications
            .store()
            .list(None, filters.school_id, &page)
            .await?,
        &page,
    ))
}

async fn submit(State(app): State<Application>, actor: Actor, input: Input) -> Result<ApiResponse> {
    let (_, school) = Service::owner(&actor)?;
    Ok(resource(
        APPLICATION,
        app.verifications
            .store()
            .submit(&actor, school, input.decode(APPLICATION)?)
            .await?,
    ))
}
