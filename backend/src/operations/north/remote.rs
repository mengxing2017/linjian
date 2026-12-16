use crate::{
    bootstrap::Application,
    business::{Actor, Error, Result, Revision},
    http::jsonapi::{ApiResponse, Input, collection, completed, resource},
    operations::{domain::*, south::port::Command},
};
use axum::{
    Router,
    extract::{ConnectInfo, OriginalUri, Path, Query as Params, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use std::{collections::HashMap, net::SocketAddr};
use uuid::Uuid;
type Keys = Path<HashMap<String, String>>;
mod home_entries;
mod home_popups;
mod services;
fn key(p: &HashMap<String, String>, k: &str) -> Result<Uuid> {
    p.get(k).and_then(|v| v.parse().ok()).ok_or(Error::NotFound)
}
fn scope(p: &HashMap<String, String>) -> Result<Option<Uuid>> {
    p.get("school").map(|_| key(p, "school")).transpose()
}
fn kind(uri: &axum::http::Uri) -> Result<(&'static str, &'static str)> {
    if uri.path().split('/').any(|s| s == "group-qrcodes") {
        Ok(("qrcode", "group-qrcodes"))
    } else if uri.path().split('/').any(|s| s == "home-banners") {
        Ok(("banner", "home-banners"))
    } else {
        Err(Error::NotFound)
    }
}
async fn list(
    State(a): State<Application>,
    actor: Actor,
    Path(p): Keys,
    OriginalUri(uri): OriginalUri,
    Params(q): Params<Query>,
) -> Result<ApiResponse> {
    let (k, t) = kind(&uri)?;
    let page = q.page();
    let v = a
        .operations
        .execute(&actor, scope(&p)?, Command::List { kind: k.into(), q })
        .await?;
    Ok(collection(
        t,
        serde_json::from_value(v).map_err(|_| Error::Unavailable)?,
        &page,
    ))
}
async fn one(
    State(a): State<Application>,
    actor: Actor,
    Path(p): Keys,
    OriginalUri(uri): OriginalUri,
) -> Result<ApiResponse> {
    let (k, t) = kind(&uri)?;
    Ok(resource(
        t,
        a.operations
            .execute(
                &actor,
                scope(&p)?,
                Command::Get {
                    kind: k.into(),
                    id: key(&p, "id")?,
                },
            )
            .await?,
    ))
}
async fn save(
    State(a): State<Application>,
    actor: Actor,
    Path(p): Keys,
    OriginalUri(uri): OriginalUri,
    input: Input,
) -> Result<ApiResponse> {
    let (k, t) = kind(&uri)?;
    if k == "qrcode" {
        return Err(Error::Invalid("请升级后台后在首页运营弹窗中编辑".into()));
    }
    Ok(resource(
        t,
        a.operations
            .execute(
                &actor,
                scope(&p)?,
                Command::Save {
                    kind: k.into(),
                    id: p.get("id").map(|_| key(&p, "id")).transpose()?,
                    input: input.decode(t)?,
                },
            )
            .await?,
    ))
}
async fn delete(
    State(a): State<Application>,
    actor: Actor,
    Path(p): Keys,
    OriginalUri(uri): OriginalUri,
    input: Input,
) -> Result<ApiResponse> {
    let (k, t) = kind(&uri)?;
    if k == "qrcode" {
        return Err(Error::Invalid("请升级后台后在首页运营弹窗中删除".into()));
    }
    a.operations
        .execute(
            &actor,
            scope(&p)?,
            Command::Delete {
                kind: k.into(),
                id: key(&p, "id")?,
                revision: input.decode::<Revision>(t)?.revision,
            },
        )
        .await?;
    Ok(completed())
}
async fn customer(State(a): State<Application>, actor: Actor) -> Result<ApiResponse> {
    Ok(resource(
        "customer-config",
        a.operations
            .execute(&actor, None, Command::Customer)
            .await?,
    ))
}
async fn save_customer(
    State(a): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        "customer-config",
        a.operations
            .execute(
                &actor,
                None,
                Command::SaveCustomer(input.decode("customer-config")?),
            )
            .await?,
    ))
}
async fn feedback_list(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    Params(q): Params<Query>,
) -> Result<ApiResponse> {
    let page = q.page();
    let v = a
        .operations
        .execute(&actor, Some(s), Command::FeedbackList(q))
        .await?;
    Ok(collection(
        "feedback",
        serde_json::from_value(v).map_err(|_| Error::Unavailable)?,
        &page,
    ))
}
async fn feedback_get(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    Ok(resource(
        "feedback",
        a.operations
            .execute(&actor, Some(s), Command::FeedbackGet(id))
            .await?,
    ))
}
async fn feedback_delete(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    a.operations
        .execute(
            &actor,
            Some(s),
            Command::FeedbackDelete {
                id,
                revision: input.decode::<Revision>("feedback")?.revision,
            },
        )
        .await?;
    Ok(completed())
}
async fn submit(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
    connect: Option<axum::Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    input: Input,
) -> Result<ApiResponse> {
    let trusted = std::env::var("LINJIAN_TRUSTED_PROXY_IPS")
        .unwrap_or_default()
        .split(',')
        .filter_map(|s| s.trim().parse().ok())
        .collect::<Vec<_>>();
    let ip = client_ip(
        connect.map(|c| c.0.0.ip()),
        headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()),
        &trusted,
    )
    .map(|ip| ip.to_string());
    Ok(resource(
        "feedback",
        a.operations
            .execute(
                &actor,
                Some(s),
                Command::Submit {
                    input: input.decode("feedback")?,
                    ip,
                },
            )
            .await?,
    ))
}
async fn display(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource(
        "operations-display",
        a.operations
            .execute(&actor, Some(s), Command::Display)
            .await?,
    ))
}
fn binary(v: crate::operations::domain::Media) -> Result<Response> {
    Ok((
        [
            (header::CONTENT_TYPE, v.mime),
            (header::CACHE_CONTROL, "private, no-store".into()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        v.bytes,
    )
        .into_response())
}
async fn customer_media(
    State(a): State<Application>,
    actor: Actor,
    Path((s, k)): Path<(Uuid, String)>,
) -> Result<Response> {
    binary(
        a.operations
            .download(
                &actor,
                s,
                crate::operations::south::port::MediaRequest::Customer(k),
            )
            .await?,
    )
}
async fn feedback_media(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id, media)): Path<(Uuid, Uuid, Uuid)>,
) -> Result<Response> {
    binary(
        a.operations
            .download(
                &actor,
                s,
                crate::operations::south::port::MediaRequest::Feedback { case: id, media },
            )
            .await?,
    )
}
async fn resource_media(
    State(a): State<Application>,
    actor: Actor,
    Path((s, id)): Path<(Uuid, Uuid)>,
) -> Result<Response> {
    binary(
        a.operations
            .download(
                &actor,
                s,
                crate::operations::south::port::MediaRequest::Resource(id),
            )
            .await?,
    )
}
#[derive(serde::Deserialize)]
struct PostOptionsQuery {
    context: String,
    #[serde(flatten)]
    page: crate::business::Page,
}

async fn post_options(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Params(query): Params<PostOptionsQuery>,
) -> Result<ApiResponse> {
    let page = query.page.clone();
    let rows = app
        .operations
        .execute(
            &actor,
            Some(school),
            Command::PostOptions {
                page: query.page,
                context: query.context,
            },
        )
        .await?;
    Ok(collection(
        "operation-post-options",
        serde_json::from_value(rows).map_err(|_| Error::Unavailable)?,
        &page,
    ))
}
pub fn router() -> Router<Application> {
    let mut router = Router::new().route(
        "/api/v1/schools/{school}/operation-post-options",
        get(post_options),
    );
    for root in ["/api/v1/schools/{school}", "/api/v1/platform"] {
        for k in ["group-qrcodes", "home-banners"] {
            router = router
                .route(&format!("{root}/{k}"), get(list).post(save))
                .route(
                    &format!("{root}/{k}/{{id}}"),
                    get(one).patch(save).delete(delete),
                );
        }
    }
    router
        .route(
            "/api/v1/platform/customer-config",
            get(customer).patch(save_customer),
        )
        .route(
            "/api/v1/schools/{school}/feedback",
            get(feedback_list).post(submit),
        )
        .route(
            "/api/v1/schools/{school}/feedback/{id}",
            get(feedback_get).delete(feedback_delete),
        )
        .route("/api/v1/schools/{school}/operations-display", get(display))
        .merge(services::router())
        .merge(home_entries::router())
        .merge(home_popups::router())
        .route(
            "/api/v1/schools/{school}/customer-images/{kind}",
            get(customer_media),
        )
        .route(
            "/api/v1/schools/{school}/operations-images/{id}",
            get(resource_media),
        )
        .route(
            "/api/v1/schools/{school}/feedback/{id}/images/{media}",
            get(feedback_media),
        )
}

#[cfg(test)]
mod query_tests {
    use super::*;

    #[test]
    fn post_options_query_parses_pagination_and_filters() {
        let uri = "/?page%5Bnumber%5D=2&page%5Bsize%5D=10&context=operation.banner.create&mine=true&search=test"
            .parse()
            .unwrap();
        let Params(query) = Params::<PostOptionsQuery>::try_from_uri(&uri).unwrap();
        assert_eq!(query.context, "operation.banner.create");
        assert_eq!(query.page.page, Some(2));
        assert_eq!(query.page.page_size, Some(10));
        assert_eq!(query.page.mine, Some(true));
        assert_eq!(query.page.search.as_deref(), Some("test"));
        assert_eq!(query.page.bounds().unwrap(), (10, 10));
    }
}
