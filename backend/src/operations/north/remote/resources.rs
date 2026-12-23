use super::*;

pub(super) fn router() -> Router<Application> {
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
    router.route(
        "/api/v1/schools/{school}/operations-images/{id}",
        get(resource_media),
    )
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

#[derive(serde::Deserialize)]
struct PostOptionsQuery {
    context: String,
    #[serde(flatten)]
    page: crate::business::Page,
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
