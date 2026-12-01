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
pub(super) async fn preview(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Params(mut query): Params<CatalogQuery>,
) -> Result<ApiResponse> {
    query.at = Some(query.at.unwrap_or_else(chrono::Utc::now));
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::Preview(query),
        "home-shortcut-previews",
    )
    .await
}
pub(super) async fn draft_preview(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::DraftPreview(input.decode("home-shortcut-previews")?),
        "home-shortcut-previews",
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
pub(super) async fn platform_draft_preview(
    State(app): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<ApiResponse> {
    actor.platform()?;
    let mut input: Value = input.decode("home-shortcut-previews")?;
    let school = crate::business::uuid(&input, "school_id")?;
    input
        .as_object_mut()
        .ok_or_else(|| Error::Invalid("预览结构无效".into()))?
        .remove("school_id");
    let draft: DraftPreviewInput = decode(&input)?;
    crate::business::require(draft.platform_default, "平台预览只接受平台默认草稿")?;
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::DraftPreview(draft),
        "home-shortcut-previews",
    )
    .await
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
