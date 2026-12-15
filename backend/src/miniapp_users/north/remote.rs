use crate::{
    bootstrap::Application,
    business::{Actor, Result},
    http::jsonapi::{ApiResponse, Input, completed, resource, singleton},
    miniapp_users::{
        domain::*,
        south::{
            adapter::postgres::Repository,
            port::{PhoneBindingStore, ProfileStore},
        },
    },
};
use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query as Params, State},
    http::header,
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use uuid::Uuid;
async fn registration_settings(
    State(app): State<Application>,
    actor: Actor,
) -> Result<ApiResponse> {
    Ok(singleton(
        "miniapp-registration-settings",
        "current",
        app.registration_settings.read(&actor).await?,
    ))
}

async fn update_registration_settings(
    State(app): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<ApiResponse> {
    Ok(singleton(
        "miniapp-registration-settings",
        "current",
        app.registration_settings
            .update(
                &actor,
                input.decode::<registration::RegistrationSettingsInput>(
                    "miniapp-registration-settings",
                )?,
            )
            .await?,
    ))
}
fn collection(mut rows: Vec<UserView>, q: &Query) -> Result<ApiResponse> {
    let (size, _) = q.bounds()?;
    let more = rows.len() > size as usize;
    rows.truncate(size as usize);
    Ok(resource("miniapp-users", rows).meta(
        serde_json::json!({"page":{"number":q.page.unwrap_or(1),"size":size,"has_more":more}}),
    ))
}
async fn list(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Params(q): Params<Query>,
) -> Result<ApiResponse> {
    crate::business::require(q.mobile.is_none(), "手机号筛选请使用搜索接口")?;
    collection(Repository(a.pool).list(&actor, Some(s), &q).await?, &q)
}
async fn platform_list(
    State(a): State<Application>,
    actor: Actor,
    Params(q): Params<Query>,
) -> Result<ApiResponse> {
    crate::business::require(q.mobile.is_none(), "手机号筛选请使用搜索接口")?;
    collection(Repository(a.pool).list(&actor, None, &q).await?, &q)
}
async fn search(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    v: Input,
) -> Result<ApiResponse> {
    let q: Query = v.decode("miniapp-user-searches")?;
    collection(Repository(a.pool).list(&actor, Some(s), &q).await?, &q)
}
async fn platform_search(
    State(a): State<Application>,
    actor: Actor,
    v: Input,
) -> Result<ApiResponse> {
    let q: Query = v.decode("miniapp-user-searches")?;
    collection(Repository(a.pool).list(&actor, None, &q).await?, &q)
}
async fn detail(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-users",
        Repository(a.pool).detail(&actor, Some(s), id).await?,
    ))
}
async fn platform_detail(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-users",
        Repository(a.pool).detail(&actor, None, id).await?,
    ))
}
async fn status(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    v: Input,
) -> Result<ApiResponse> {
    Repository(a.pool)
        .status(&actor, Some(s), id, decode_status(v)?)
        .await?;
    Ok(completed())
}
async fn platform_status(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    v: Input,
) -> Result<ApiResponse> {
    Repository(a.pool)
        .status(&actor, None, id, decode_status(v)?)
        .await?;
    Ok(completed())
}
fn decode_status(input: Input) -> Result<StatusInput> {
    let status: StatusInput = input.decode("miniapp-user-statuses")?;
    crate::business::require(
        status.operation.is_some() || status.status != "banned",
        "请刷新后台并选择封禁时长",
    )?;
    Ok(status)
}
async fn profile(State(a): State<Application>, actor: Actor) -> Result<ApiResponse> {
    crate::business::require(!actor.is_admin_browser(), "请使用小程序身份")?;
    Ok(resource(
        "miniapp-profiles",
        Repository(a.pool).own(actor.id).await?,
    ))
}
async fn edit_profile(State(a): State<Application>, actor: Actor, v: Input) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-profiles",
        Repository(a.pool)
            .profile(&actor, v.decode("miniapp-profiles")?)
            .await?,
    ))
}
async fn phone_binding(State(a): State<Application>, actor: Actor) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-phone-bindings",
        a.phone_bindings.store.phone_binding(&actor).await?,
    ))
}
async fn bind_phone(
    State(a): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-phone-bindings",
        a.phone_bindings
            .bind(&actor, input.decode("miniapp-phone-bindings")?)
            .await?,
    ))
}
async fn revoke_phone(
    State(a): State<Application>,
    actor: Actor,
    Params(input): Params<phone::RevokePhoneInput>,
) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-phone-bindings",
        a.phone_bindings
            .store
            .revoke_phone(&actor, input.revision)
            .await?,
    ))
}
async fn platform_mobile(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    v: Input,
) -> Result<ApiResponse> {
    Repository(a.pool)
        .mobile(&actor, id, v.decode("miniapp-user-mobiles")?, true)
        .await?;
    Ok(completed())
}
async fn school(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    v: Input,
) -> Result<ApiResponse> {
    Repository(a.pool)
        .school(&actor, id, v.decode("miniapp-user-schools")?)
        .await?;
    Ok(completed())
}
async fn upload(State(a): State<Application>, actor: Actor, b: Bytes) -> Result<ApiResponse> {
    let id = Repository(a.pool)
        .upload(&actor, b.to_vec(), a.options.files.clone())
        .await?;
    Ok(singleton(
        "miniapp-avatar-assets",
        id,
        serde_json::json!({"url":format!("/api/v1/miniapp/avatar-assets/{id}")}),
    ))
}
async fn avatar(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<Response> {
    let (mime, bytes) = Repository(a.pool)
        .avatar(&actor, id, a.options.files.clone())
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
async fn default_avatar(Path(key): Path<String>) -> Result<Response> {
    let bytes = crate::media::default_avatars::bytes(&key)?;
    Ok((
        [
            (header::CONTENT_TYPE, "image/png"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
        ],
        bytes,
    )
        .into_response())
}
async fn default_avatars() -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-default-avatars",
        crate::media::default_avatars::catalog()?,
    ))
}
pub fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/platform/miniapp-registration-settings",
            get(registration_settings).put(update_registration_settings),
        )
        .route(
            "/api/v1/schools/{school}/miniapp-users/searches",
            post(search),
        )
        .route(
            "/api/v1/platform/miniapp-users/searches",
            post(platform_search),
        )
        .route("/api/v1/schools/{school}/miniapp-users", get(list))
        .route("/api/v1/schools/{school}/miniapp-users/{id}", get(detail))
        .route(
            "/api/v1/schools/{school}/miniapp-users/{id}/status",
            put(status),
        )
        .route("/api/v1/platform/miniapp-users", get(platform_list))
        .route("/api/v1/platform/miniapp-users/{id}", get(platform_detail))
        .route(
            "/api/v1/platform/miniapp-users/{id}/status",
            put(platform_status),
        )
        .route(
            "/api/v1/platform/miniapp-users/{id}/mobile",
            put(platform_mobile),
        )
        .route("/api/v1/platform/miniapp-users/{id}/school", put(school))
        .route("/api/v1/miniapp/profile", get(profile).put(edit_profile))
        .route(
            "/api/v1/miniapp/profile/phone-binding",
            get(phone_binding).delete(revoke_phone),
        )
        .route("/api/v1/miniapp/profile/phone-bindings", post(bind_phone))
        .route("/api/v1/miniapp/avatar-assets", post(upload))
        .route("/api/v1/miniapp/avatar-assets/{id}", get(avatar))
        .route("/api/v1/miniapp/default-avatars", get(default_avatars))
        .layer(DefaultBodyLimit::max(5 * 1024 * 1024))
        .layer(axum::middleware::map_response(
            |mut r: Response| async move {
                r.headers_mut().insert(
                    header::CACHE_CONTROL,
                    axum::http::HeaderValue::from_static("private, no-store"),
                );
                r
            },
        ))
        .merge(Router::new().route(
            "/api/v1/miniapp/default-avatar-assets/{key}",
            get(default_avatar),
        ))
}
