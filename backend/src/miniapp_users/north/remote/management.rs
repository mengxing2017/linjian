use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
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
    collection(a.miniapp_users.list(&actor, Some(s), &q).await?, &q)
}

async fn platform_list(
    State(a): State<Application>,
    actor: Actor,
    Params(q): Params<Query>,
) -> Result<ApiResponse> {
    crate::business::require(q.mobile.is_none(), "手机号筛选请使用搜索接口")?;
    collection(a.miniapp_users.list(&actor, None, &q).await?, &q)
}

async fn search(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    v: Input,
) -> Result<ApiResponse> {
    let q: Query = v.decode("miniapp-user-searches")?;
    collection(a.miniapp_users.list(&actor, Some(s), &q).await?, &q)
}

async fn platform_search(
    State(a): State<Application>,
    actor: Actor,
    v: Input,
) -> Result<ApiResponse> {
    let q: Query = v.decode("miniapp-user-searches")?;
    collection(a.miniapp_users.list(&actor, None, &q).await?, &q)
}

async fn detail(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-users",
        a.miniapp_users.detail(&actor, Some(s), id).await?,
    ))
}

async fn platform_detail(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource(
        "miniapp-users",
        a.miniapp_users.detail(&actor, None, id).await?,
    ))
}

async fn status(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    v: Input,
) -> Result<ApiResponse> {
    a.miniapp_users
        .status(&actor, Some(s), id, v.decode("miniapp-user-statuses")?)
        .await?;
    Ok(completed())
}

async fn platform_status(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    v: Input,
) -> Result<ApiResponse> {
    a.miniapp_users
        .status(&actor, None, id, v.decode("miniapp-user-statuses")?)
        .await?;
    Ok(completed())
}

async fn platform_mobile(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    v: Input,
) -> Result<ApiResponse> {
    a.miniapp_users
        .platform_mobile(&actor, id, v.decode("miniapp-user-mobiles")?)
        .await?;
    Ok(completed())
}

async fn school(
    State(a): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    v: Input,
) -> Result<ApiResponse> {
    a.miniapp_users
        .school(&actor, id, v.decode("miniapp-user-schools")?)
        .await?;
    Ok(completed())
}
