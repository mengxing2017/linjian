use super::*;

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ReportPage {
    #[serde(rename = "page[number]")]
    number: Option<i64>,
    #[serde(rename = "page[size]")]
    size: Option<i64>,
}
impl ReportPage {
    fn page(self) -> Page {
        Page {
            page: self.number,
            page_size: self.size,
            ..Default::default()
        }
    }
}
pub(super) async fn report(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::Report(input.decode("operation-reports")?),
        "operation-reports",
    )
    .await
}
pub(super) async fn read_report(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    Params(page): Params<ReportPage>,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        Some(school),
        ServiceCommand::ReadReport {
            id,
            export: false,
            page: page.page(),
        },
        "operation-reports",
    )
    .await
}
pub(super) async fn export(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
) -> Result<Response> {
    let result = app
        .operations
        .execute(
            &actor,
            Some(school),
            Command::Services(ServiceCommand::ReadReport {
                id,
                export: true,
                page: Page::default(),
            }),
        )
        .await?;
    crate::resources::reports()
        .run(move || report_csv(result))
        .await
}
fn report_csv(result: Value) -> Result<Response> {
    let mut csv = csv::Writer::from_writer(Vec::new());
    let columns = [
        "day",
        "school_id",
        "resource_id",
        "channel",
        "target_version",
        "title",
        "provider",
        "cooperation_id",
        "placement",
        "views",
        "clicks",
        "api_success",
        "cancel",
        "fail",
        "copy_success",
        "qr_displayed",
        "webview_loaded",
        "webview_failed",
        "unreported",
        "ctr",
        "success_rate",
        "cancel_rate",
        "webview_load_rate",
    ];
    csv.write_record(columns).map_err(|_| Error::Unavailable)?;
    for row in result["report"]["rows"]
        .as_array()
        .ok_or(Error::Unavailable)?
    {
        let fields: Vec<String> = columns
            .iter()
            .map(|key| {
                let cell = if ["title", "provider", "cooperation_id", "placement"].contains(key) {
                    &row["dimensions"][*key]
                } else {
                    &row[*key]
                };
                let value = cell.as_str().map(str::to_owned).unwrap_or_else(|| {
                    if cell.is_null() {
                        String::new()
                    } else {
                        cell.to_string()
                    }
                });
                if value
                    .trim_start()
                    .starts_with(['=', '+', '-', '@', '\t', '\r'])
                {
                    format!("'{value}")
                } else {
                    value
                }
            })
            .collect();
        csv.write_record(fields).map_err(|_| Error::Unavailable)?;
        crate::business::require(
            csv.get_ref().len() <= 16 * 1024 * 1024,
            "导出超过十六 MiB，请缩小范围",
        )?;
    }
    let bytes = csv.into_inner().map_err(|_| Error::Unavailable)?;
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=linjian-operation-report.csv",
            ),
        ],
        bytes,
    )
        .into_response())
}
pub(super) async fn platform_report(
    State(app): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        None,
        ServiceCommand::Report(input.decode("operation-reports")?),
        "operation-reports",
    )
    .await
}
pub(super) async fn platform_read_report(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    Params(page): Params<ReportPage>,
) -> Result<ApiResponse> {
    run(
        app,
        actor,
        None,
        ServiceCommand::ReadReport {
            id,
            export: false,
            page: page.page(),
        },
        "operation-reports",
    )
    .await
}
pub(super) async fn platform_export(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<Response> {
    let result = app
        .operations
        .execute(
            &actor,
            None,
            Command::Services(ServiceCommand::ReadReport {
                id,
                export: true,
                page: Page::default(),
            }),
        )
        .await?;
    crate::resources::reports()
        .run(move || report_csv(result))
        .await
}
