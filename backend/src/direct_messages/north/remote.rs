use crate::{
    bootstrap::Application,
    business::{Actor, Result},
    direct_messages::domain::*,
    http::jsonapi::{Input, resource},
};
use axum::{
    Router,
    extract::{DefaultBodyLimit, Path, Query as HttpQuery, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use serde_json::json;
use uuid::Uuid;

pub fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/miniapp/direct-message-availability",
            get(availability),
        )
        .route(
            "/api/v1/platform/direct-message-settings",
            get(settings).put(change_settings),
        )
        .route(
            "/api/v1/platform/direct-message-moderators",
            get(moderators),
        )
        .route(
            "/api/v1/platform/direct-message-moderators/{account}",
            get(moderator).put(set_moderator),
        )
        .route(
            "/api/v1/platform/direct-message-moderation/conversations",
            get(platform_moderation_list),
        )
        .route(
            "/api/v1/platform/direct-message-moderation/conversations/{id}/view",
            post(platform_moderation_view),
        )
        .route(
            "/api/v1/schools/{school}/direct-message-moderation/conversations",
            get(school_moderation_list),
        )
        .route(
            "/api/v1/schools/{school}/direct-message-moderation/conversations/{id}/view",
            post(school_moderation_view),
        )
        .route("/api/v1/schools/{school}/relationships", get(relationships))
        .route(
            "/api/v1/schools/{school}/relationships/{target}",
            get(relationship),
        )
        .route(
            "/api/v1/schools/{school}/direct-message-blocks/{target}",
            put(block).delete(unblock),
        )
        .route(
            "/api/v1/miniapp/direct-message-conversations",
            get(list).post(create),
        )
        .route(
            "/api/v1/miniapp/direct-message-conversations/{id}/messages",
            get(messages).post(send),
        )
        .route(
            "/api/v1/miniapp/direct-message-conversations/{id}/read",
            post(read),
        )
        .route(
            "/api/v1/miniapp/direct-message-conversations/{id}/preferences",
            put(preferences),
        )
        .route("/api/v1/miniapp/direct-message-summary", get(summary))
        .route("/api/v1/miniapp/direct-message-reports", post(report))
        .route(
            "/api/v1/platform/official-direct-message-conversations",
            get(official_list).post(official_start),
        )
        .route(
            "/api/v1/platform/official-direct-message-conversations/{id}/messages",
            get(official_messages).post(official_send),
        )
        .route(
            "/api/v1/platform/official-direct-message-conversations/{id}/read",
            post(official_read),
        )
        .route(
            "/api/v1/platform/official-direct-message-agents/{admin}",
            get(agent).put(set_agent),
        )
        .route("/api/v1/platform/direct-message-reports", get(reports))
        .route(
            "/api/v1/platform/direct-message-reports/{id}",
            get(evidence).put(resolve),
        )
        .layer(DefaultBodyLimit::max(16 * 1024))
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}
fn browser(headers: &HeaderMap, app: &Application, actor: &Actor) -> Result<()> {
    actor.platform()?;
    browser_origin(headers, app, actor)
}
fn browser_origin(headers: &HeaderMap, app: &Application, actor: &Actor) -> Result<()> {
    if !actor.is_admin_browser() {
        return Err(crate::business::Error::Forbidden);
    }
    let mut origins = headers.clone();
    if !headers.contains_key(header::ORIGIN) {
        if headers
            .get("sec-fetch-site")
            .and_then(|value| value.to_str().ok())
            != Some("same-origin")
            || headers
                .get("x-csrf-token")
                .and_then(|value| value.to_str().ok())
                != Some(actor.csrf.as_str())
        {
            return Err(crate::business::Error::Forbidden);
        }
        let origin = headers
            .get(header::REFERER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| url::Url::parse(value).ok())
            .map(|value| value.origin().ascii_serialization())
            .ok_or(crate::business::Error::Forbidden)?;
        origins.insert(
            header::ORIGIN,
            origin
                .parse()
                .map_err(|_| crate::business::Error::Forbidden)?,
        );
    }
    let origin = crate::identity::north::remote::check_origin(&origins, app)?;
    if actor.login_origin.as_deref() != Some(origin.as_str()) {
        return Err(crate::business::Error::Forbidden);
    }
    Ok(())
}
async fn execute(
    app: Application,
    actor: Actor,
    operation: Operation,
    kind: &str,
) -> Result<Response> {
    let mut value = app.direct_messages.execute(&actor, operation).await?;
    let response = if value.get("items").is_some() && value.get("conversation").is_none() {
        let items = value.as_object_mut().unwrap().remove("items").unwrap();
        resource(kind, items).meta(value)
    } else {
        if value.get("id").is_none() {
            value["id"] = json!(actor.id);
        }
        resource(kind, value)
    };
    let mut response = response.into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, "private, no-store".parse().unwrap());
    Ok(response)
}
async fn availability(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::Availability,
        "direct-message-availability",
    )
    .await
}
async fn settings(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(app, actor, Operation::Settings, "direct-message-settings").await
}
async fn change_settings(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::ChangeSettings(input.decode("direct-message-settings")?),
        "direct-message-settings",
    )
    .await
}
async fn moderators(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(query): HttpQuery<ModeratorListQuery>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::Moderators(query),
        "direct-message-moderators",
    )
    .await
}

async fn moderator(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(account): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::Moderator(account),
        "direct-message-moderators",
    )
    .await
}
async fn set_moderator(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(account): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::SetModerator(account, input.decode("direct-message-moderators")?),
        "direct-message-moderators",
    )
    .await
}
async fn platform_moderation_list(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(query): HttpQuery<ModerationQuery>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::ModerationList(None, query),
        "direct-message-moderation-conversations",
    )
    .await
}
async fn school_moderation_list(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(school): Path<Uuid>,
    HttpQuery(query): HttpQuery<ModerationQuery>,
) -> Result<Response> {
    browser_origin(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::ModerationList(Some(school), query),
        "direct-message-moderation-conversations",
    )
    .await
}
async fn platform_moderation_view(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::ModerationView(None, id, input.decode("direct-message-moderation-views")?),
        "direct-message-moderation-views",
    )
    .await
}
async fn school_moderation_view(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path((school, id)): Path<(Uuid, Uuid)>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser_origin(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::ModerationView(
            Some(school),
            id,
            input.decode("direct-message-moderation-views")?,
        ),
        "direct-message-moderation-views",
    )
    .await
}
async fn relationships(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::Relationships(school, query),
        "direct-message-relationships",
    )
    .await
}
async fn relationship(
    State(app): State<Application>,
    actor: Actor,
    Path((school, target)): Path<(Uuid, Uuid)>,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::Relationship(school, target),
        "direct-message-relationships",
    )
    .await
}
async fn list(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::List(query),
        "direct-message-conversations",
    )
    .await
}
async fn create(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    let input: CreatePeer = input.decode("direct-message-conversations")?;
    execute(
        app,
        actor,
        Operation::Create(input.target_account_id),
        "direct-message-conversations",
    )
    .await
}
async fn messages(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::Messages(id, query),
        "direct-message-timelines",
    )
    .await
}
async fn send(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::Send(id, input.decode("direct-messages")?),
        "direct-messages",
    )
    .await
}
async fn read(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    let input: MarkRead = input.decode("direct-message-read-cursors")?;
    execute(
        app,
        actor,
        Operation::Read(id, input.through_seq),
        "direct-message-read-cursors",
    )
    .await
}
async fn preferences(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    let input: Preferences = input.decode("direct-message-preferences")?;
    execute(
        app,
        actor,
        Operation::Preferences(id, input.muted),
        "direct-message-preferences",
    )
    .await
}
async fn summary(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    execute(app, actor, Operation::Summary, "direct-message-summaries").await
}
async fn block(
    State(app): State<Application>,
    actor: Actor,
    Path((school, target)): Path<(Uuid, Uuid)>,
    HttpQuery(_): HttpQuery<Empty>,
    body: axum::body::Bytes,
) -> Result<Response> {
    crate::business::require(body.is_empty(), "私信屏蔽不接受请求体")?;
    execute(
        app,
        actor,
        Operation::Block(school, target, true),
        "direct-message-relationships",
    )
    .await
}
async fn unblock(
    State(app): State<Application>,
    actor: Actor,
    Path((school, target)): Path<(Uuid, Uuid)>,
    HttpQuery(_): HttpQuery<Empty>,
    body: axum::body::Bytes,
) -> Result<Response> {
    crate::business::require(body.is_empty(), "私信屏蔽不接受请求体")?;
    execute(
        app,
        actor,
        Operation::Block(school, target, false),
        "direct-message-relationships",
    )
    .await
}
async fn report(
    State(app): State<Application>,
    actor: Actor,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    execute(
        app,
        actor,
        Operation::Report(input.decode("direct-message-reports")?),
        "direct-message-reports",
    )
    .await
}
async fn official_list(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::OfficialList(query),
        "direct-message-conversations",
    )
    .await
}
async fn official_start(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::OfficialStart(input.decode("official-direct-message-contacts")?),
        "official-direct-message-contacts",
    )
    .await
}
async fn official_messages(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(query): HttpQuery<Query>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::OfficialMessages(id, query),
        "direct-message-timelines",
    )
    .await
}
async fn official_send(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::OfficialSend(id, input.decode("direct-messages")?),
        "direct-messages",
    )
    .await
}
async fn official_read(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    let input: MarkRead = input.decode("direct-message-read-cursors")?;
    execute(
        app,
        actor,
        Operation::OfficialRead(id, input.through_seq),
        "direct-message-read-cursors",
    )
    .await
}
async fn agent(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::GetAgent(id),
        "official-direct-message-agents",
    )
    .await
}
async fn set_agent(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::SetAgent(id, input.decode("official-direct-message-agents")?),
        "official-direct-message-agents",
    )
    .await
}
async fn reports(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(app, actor, Operation::Reports, "direct-message-reports").await
}
async fn evidence(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    execute(
        app,
        actor,
        Operation::Evidence(id),
        "direct-message-reports",
    )
    .await
}
async fn resolve(
    State(app): State<Application>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    HttpQuery(_): HttpQuery<Empty>,
    input: Input,
) -> Result<Response> {
    browser(&headers, &app, &actor)?;
    let input: Resolution = input.decode("direct-message-report-resolutions")?;
    execute(
        app,
        actor,
        Operation::Resolve(id, input.resolution),
        "direct-message-reports",
    )
    .await
}
