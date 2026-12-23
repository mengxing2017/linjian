use crate::{
    bootstrap::Application,
    business::{Actor, Result},
    community::domain::hot_posts::{
        AdminCommand, HotPostsQuery, Period, PeriodRequest, Preview, RecommendationQuery,
    },
    http::jsonapi::{ApiResponse, Input, resource, singleton},
};
use axum::{
    Router,
    extract::{Path, Query, State},
    http::{HeaderValue, header},
    middleware,
    response::{IntoResponse, Response},
    routing::{get, patch, post},
};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DisplayQuery {
    period: Option<PeriodRequest>,
    limit: Option<u8>,
}

async fn hot_posts(
    State(application): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(query): Query<DisplayQuery>,
) -> Result<Response> {
    let started = std::time::Instant::now();
    tracing::info!("school hot posts read started");
    let result = match query.period {
        Some(period) => {
            application
                .community
                .hot_posts
                .display_hot_posts(&actor, school, period, query.limit)
                .await
        }
        None => {
            application
                .community
                .hot_posts
                .hot_posts(
                    &actor,
                    school,
                    HotPostsQuery {
                        limit: query.limit.unwrap_or(10),
                    },
                )
                .await
        }
    };
    let error_kind = match result.as_ref().err() {
        None => "none",
        Some(crate::business::Error::Forbidden) => "forbidden",
        Some(crate::business::Error::SchoolUnavailable) => "school_unavailable",
        Some(crate::business::Error::Invalid(_)) => "validation",
        Some(_) => "unavailable",
    };
    tracing::info!(
        elapsed_ms = started.elapsed().as_millis() as u64,
        item_count = result.as_ref().map(|value| value.items.len()).unwrap_or(0),
        succeeded = result.is_ok(),
        error_kind,
        "school hot posts read"
    );
    let result = result?;
    Ok(resource("hot-posts", result.items)
        .meta(serde_json::to_value(result.meta).map_err(|_| crate::business::Error::Unavailable)?)
        .into_response())
}

const SETTINGS: &str = "hot-ranking-settings";
const RECOMMENDATIONS: &str = "hot-ranking-recommendations";
const PREVIEW: &str = "hot-ranking-previews";

async fn settings(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(singleton(
        SETTINGS,
        school,
        app.community
            .hot_posts
            .manage_hot_ranking(&actor, school, AdminCommand::Settings)
            .await?,
    ))
}

async fn save_settings(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    Ok(singleton(
        SETTINGS,
        school,
        app.community
            .hot_posts
            .manage_hot_ranking(
                &actor,
                school,
                AdminCommand::SaveSettings(input.decode(SETTINGS)?),
            )
            .await?,
    ))
}

async fn list(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(query): Query<RecommendationQuery>,
) -> Result<ApiResponse> {
    let page = query.page.unwrap_or(1).max(1);
    let mut value = app
        .community
        .hot_posts
        .manage_hot_ranking(&actor, school, AdminCommand::List(query))
        .await?;
    Ok(resource(RECOMMENDATIONS, value["items"].take())
        .meta(json!({"page": {"number": page, "size": 20, "has_more": value["has_more"]}})))
}

async fn create(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        RECOMMENDATIONS,
        app.community
            .hot_posts
            .manage_hot_ranking(
                &actor,
                school,
                AdminCommand::Save(None, input.decode(RECOMMENDATIONS)?),
            )
            .await?,
    ))
}

async fn update(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        RECOMMENDATIONS,
        app.community
            .hot_posts
            .manage_hot_ranking(
                &actor,
                school,
                AdminCommand::Save(Some(id), input.decode(RECOMMENDATIONS)?),
            )
            .await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Revision {
    revision: i64,
}

async fn withdraw(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    let Revision { revision } = input.decode(RECOMMENDATIONS)?;
    Ok(resource(
        RECOMMENDATIONS,
        app.community
            .hot_posts
            .manage_hot_ranking(&actor, school, AdminCommand::Withdraw(id, revision))
            .await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PreviewQuery {
    period: Period,
    at: Option<chrono::DateTime<chrono::Utc>>,
}

async fn preview(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(query): Query<PreviewQuery>,
) -> Result<ApiResponse> {
    let input = Preview {
        period: query.period,
        at: query.at,
        settings: None,
        recommendation: None,
        recommendation_id: None,
    };
    Ok(singleton(
        PREVIEW,
        school,
        app.community
            .hot_posts
            .manage_hot_ranking(&actor, school, AdminCommand::Preview(input, false))
            .await?,
    ))
}

async fn preview_draft(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    Ok(singleton(
        PREVIEW,
        school,
        app.community
            .hot_posts
            .manage_hot_ranking(
                &actor,
                school,
                AdminCommand::Preview(input.decode(PREVIEW)?, true),
            )
            .await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Search {
    search: String,
}

async fn candidates(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Query(query): Query<Search>,
) -> Result<ApiResponse> {
    let mut value = app
        .community
        .hot_posts
        .manage_hot_ranking(&actor, school, AdminCommand::Candidates(query.search))
        .await?;
    Ok(resource("hot-ranking-candidates", value["items"].take()))
}

pub fn router() -> Router<Application> {
    Router::new()
        .route("/api/v1/schools/{school}/hot-posts", get(hot_posts))
        .route(
            "/api/v1/schools/{school}/hot-ranking/settings",
            get(settings).patch(save_settings),
        )
        .route(
            "/api/v1/schools/{school}/hot-ranking/recommendations",
            get(list).post(create),
        )
        .route(
            "/api/v1/schools/{school}/hot-ranking/recommendations/{id}",
            patch(update),
        )
        .route(
            "/api/v1/schools/{school}/hot-ranking/recommendations/{id}/withdraw",
            post(withdraw),
        )
        .route(
            "/api/v1/schools/{school}/hot-ranking/preview",
            get(preview).post(preview_draft),
        )
        .route(
            "/api/v1/schools/{school}/hot-ranking/candidates",
            get(candidates),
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
