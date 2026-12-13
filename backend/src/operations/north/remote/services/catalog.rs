use super::*;

pub(super) async fn catalog(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Params(query): Params<CatalogQuery>,
) -> Result<ApiResponse> {
    if query.at.is_some() {
        return Err(Error::Invalid("成员接口不接受预览时间".into()));
    }
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::Catalog(query),
        "operation-services",
    )
    .await
}
pub(super) async fn detail(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::Detail(id),
        "operation-services",
    )
    .await
}
pub(super) async fn resolve(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    Params(query): Params<ResolveInput>,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::Resolve {
            id,
            version: query.version,
            channel: query.channel,
        },
        "operation-service-resolutions",
    )
    .await
}
pub(super) async fn media(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id, asset)): Path<(Uuid, Uuid, Uuid)>,
    Params(query): Params<MediaQuery>,
) -> Result<Response> {
    binary(
        app.operations
            .download(
                &actor,
                school,
                crate::operations::south::port::MediaRequest::Service {
                    id,
                    asset,
                    version: query.version,
                    channel: query.channel,
                },
            )
            .await?,
    )
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ResolveInput {
    version: Option<Uuid>,
    channel: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct MediaQuery {
    version: Option<Uuid>,
    channel: Option<String>,
}
