use super::*;

pub(super) async fn marketing(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::Marketing,
        "school-marketing",
    )
    .await
}
pub(super) async fn marketing_event(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::MarketingEvent(input.decode("marketing-events")?),
        "marketing-events",
    )
    .await
}
pub(super) async fn marketing_settings(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::MarketingSettings,
        "school-marketing",
    )
    .await
}
pub(super) async fn marketing_setting(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    input: Input,
) -> Result<ApiResponse> {
    let value: MarketingSetting = input.decode("school-marketing")?;
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::MarketingSetting {
            id,
            revision: value.revision,
            enabled: value.enabled,
        },
        "school-marketing",
    )
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MarketingSetting {
    revision: i64,
    enabled: bool,
}
