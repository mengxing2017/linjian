use super::*;

pub enum ServiceCommand {
    ListTags,
    SaveTag {
        id: Option<Uuid>,
        input: ServiceTagInput,
    },
    PostOptions {
        search: String,
        selected: Option<Uuid>,
    },
    ManageDetail {
        entity: String,
        id: Uuid,
    },
    ManageList {
        entity: String,
        query: CatalogQuery,
    },
    Save {
        entity: String,
        id: Option<Uuid>,
        input: serde_json::Value,
    },
    Delete {
        entity: String,
        id: Uuid,
        revision: i64,
    },
    TargetDecision {
        id: Uuid,
        input: DecisionInput,
    },
    Catalog(CatalogQuery),
    Detail(Uuid),
    SetVisibility {
        id: Uuid,
        input: VisibilityInput,
    },
    ListVisibility(CatalogQuery),
    Metric(MetricInput),
    Outcome(OutcomeInput),
    Report(ReportInput),
    ReadReport {
        id: Uuid,
        export: bool,
        page: Page,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ServiceTagInput {
    pub name: String,
    pub sort_order: i32,
    pub archived: bool,
    pub revision: i64,
}

impl ServiceCommand {
    pub fn validate(&self) -> Result<()> {
        match self {
            Self::SaveTag { id, input } => {
                let name = input.name.trim();
                text(name, 1, 20)?;
                require(
                    !name.chars().any(char::is_control) && name != "其他服务",
                    "分类标签名称无效",
                )?;
                require(
                    input.revision >= 0 && (id.is_some() || input.revision == 0),
                    "版本无效",
                )?;
            }
            Self::PostOptions { search, .. } => {
                text(search, 0, 100)?;
            }
            Self::Catalog(query) | Self::ListVisibility(query) | Self::ManageList { query, .. } => {
                require(query.at.is_none(), "服务入口不接受预览时间")?;
                query.page().bounds()?;
                if let Some(value) = &query.search {
                    text(value, 0, 100)?;
                }
            }
            Self::Save { entity, input, .. } => match entity.as_str() {
                "home-shortcuts" => decode::<ShortcutInput>(input)?.validate()?,
                _ => return Err(crate::business::Error::NotFound),
            },
            Self::Metric(value) => {
                require(
                    matches!(value.event_type.as_str(), "view" | "click"),
                    "事件类型无效",
                )?;
                timestamp(value.occurred_at)?;
                require(
                    matches!(
                        value.placement.as_str(),
                        "home_banner" | "home_shortcut" | "more_services" | "service_detail"
                    ),
                    "展示位置无效",
                )?;
                require(
                    (value.event_type == "click") == value.attempt_id.is_some(),
                    "点击必须关联独立 attempt，曝光不得指定 attempt",
                )?;
            }
            Self::Outcome(value) => {
                require(
                    matches!(
                        value.outcome.as_str(),
                        "api_success"
                            | "cancel"
                            | "fail"
                            | "copy_success"
                            | "qr_displayed"
                            | "webview_loaded"
                            | "webview_failed"
                    ),
                    "阶段结果无效",
                )?;
                timestamp(value.occurred_at)?;
                require(
                    matches!(
                        value.stage.as_str(),
                        "navigation_api" | "clipboard_api" | "qr_display" | "webview_load"
                    ),
                    "动作阶段无效",
                )?;
            }
            Self::TargetDecision { input, .. } => {
                require(
                    input.revision >= 0
                        && matches!(
                            input.decision.as_str(),
                            "submit" | "approve" | "reject" | "withdraw"
                        ),
                    "审核动作无效",
                )?;
                text(
                    &input.reason,
                    if matches!(input.decision.as_str(), "reject" | "withdraw") {
                        1
                    } else {
                        0
                    },
                    1000,
                )?;
            }
            Self::SetVisibility { input, .. } => require(input.revision >= 0, "版本无效")?,
            Self::ReadReport { page, .. } => {
                page.bounds()?;
            }
            Self::Report(input) => {
                require(input.school_ids.len() <= 200, "报表最多选择两百所学校")?;
                require(
                    input.placement.as_deref().is_none_or(|value| {
                        matches!(
                            value,
                            "home_banner" | "home_shortcut" | "more_services" | "service_detail"
                        )
                    }),
                    "报表展示位置无效",
                )?;
                require(
                    input.starts_at < input.ends_at
                        && (input.ends_at - input.starts_at).num_seconds() <= 365 * 86400,
                    "报表范围须在一年内",
                )?;
                for time in [input.starts_at, input.ends_at] {
                    require(
                        (time.timestamp() + 8 * 3600).rem_euclid(86400) == 0
                            && time.timestamp_subsec_nanos() == 0,
                        "报告开始时间和结束时间都必须为北京时间当天 00:00",
                    )?;
                }
            }
            _ => {}
        }
        Ok(())
    }
}
