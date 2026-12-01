use super::*;

pub enum ServiceCommand {
    Options,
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
    Resolve {
        id: Uuid,
        version: Option<Uuid>,
        channel: Option<String>,
    },
    Override {
        id: Uuid,
        input: OverrideInput,
    },
    Reset {
        id: Uuid,
        revision: i64,
    },
    Batch {
        reorder: bool,
        input: BatchInput,
    },
    Preview(CatalogQuery),
    DraftPreview(DraftPreviewInput),
    Metric(MetricInput),
    Outcome(OutcomeInput),
    Media {
        id: Uuid,
        asset: Uuid,
        version: Option<Uuid>,
        channel: Option<String>,
    },
    Report(ReportInput),
    ReadReport {
        id: Uuid,
        export: bool,
        page: Page,
    },
    Marketing,
    MarketingSettings,
    MarketingEvent(MarketingEvent),
    MarketingSetting {
        id: Uuid,
        revision: i64,
        enabled: bool,
    },
}
impl ServiceCommand {
    pub fn validate(&self) -> Result<()> {
        match self {
            Self::DraftPreview(input) => input.draft.validate()?,
            Self::Catalog(query) | Self::Preview(query) | Self::ManageList { query, .. } => {
                require(
                    !matches!(self, Self::Catalog(_)) || query.at.is_none(),
                    "成员展示不允许指定预览时间",
                )?;
                query.page().bounds()?;
                if let Some(value) = &query.search {
                    text(value, 0, 100)?;
                }
            }
            Self::Save { entity, input, .. } => match entity.as_str() {
                "home-shortcuts" => decode::<ShortcutInput>(input)?.validate()?,
                "operation-service-targets" => decode::<TargetInput>(input)?.validate()?,
                "operation-service-categories" => {
                    let value: CategoryInput = decode(input)?;
                    text(&value.name, 1, 40)?;
                    require(value.revision >= 0, "版本无效")?;
                }
                "operation-partners" => {
                    let value: PartnerInput = decode(input)?;
                    text(&value.name, 1, 100)?;
                    text(&value.contact, 1, 200)?;
                    require(value.revision >= 0, "版本无效")?;
                }
                "operation-cooperations" => {
                    let value: CooperationInput = decode(input)?;
                    require(value.school_ids.len() <= 200, "合作学校范围过多")?;
                    text(&value.name, 1, 100)?;
                    text(&value.disclosure, 1, 500)?;
                    require(
                        value.revision >= 0
                            && matches!(value.model.as_str(), "service" | "sponsor" | "cps")
                            && value
                                .starts_at
                                .zip(value.ends_at)
                                .is_none_or(|(start, end)| start < end),
                        "合作模式或期限无效",
                    )?;
                    require(
                        value.channel_code.len() <= 80
                            && value.channel_code.bytes().all(|byte| {
                                byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-')
                            }),
                        "仅允许非个人化渠道代码",
                    )?;
                }
                "marketing-slots" => {
                    let value: MarketingInput = decode(input)?;
                    text(&value.name, 1, 100)?;
                    text(&value.qualification, 1, 2000)?;
                    require(
                        value.revision >= 0
                            && matches!(value.format.as_str(), "custom" | "rewarded")
                            && value.ad_unit_id.starts_with("adunit-")
                            && value.ad_unit_id.len() <= 80
                            && value
                                .ad_unit_id
                                .bytes()
                                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-'),
                        "官方单元配置无效",
                    )?;
                    require(
                        if value.format == "rewarded" {
                            value.reward_scene.as_deref() == Some("service_theme")
                        } else {
                            value.reward_scene.is_none()
                        },
                        "仅支持无资产价值的本次服务区主题权益",
                    )?;
                }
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
            Self::MarketingEvent(value) => {
                require(
                    matches!(
                        value.event_type.as_str(),
                        "loaded"
                            | "error"
                            | "show_api_success"
                            | "closed_early"
                            | "client_completed"
                    ),
                    "营销事件类型无效",
                )?;
                timestamp(value.occurred_at)?;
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
                text(&input.reason, 1, 1000)?;
            }
            Self::Override { input, .. } => {
                require(input.revision >= 0, "版本无效")?;
                for (value, minimum, maximum) in [
                    (&input.presentation.title, 1, 40),
                    (&input.presentation.subtitle, 0, 80),
                    (&input.presentation.badge, 0, 12),
                ] {
                    if let Some(value) = value {
                        text(value, minimum, maximum)?;
                    }
                }
            }
            Self::Batch { input, .. } => {
                require(
                    !input.items.is_empty() && input.items.len() <= 1000,
                    "批量范围无效",
                )?;
                let unique: std::collections::BTreeSet<_> =
                    input.items.iter().map(|value| value.id).collect();
                require(
                    unique.len() == input.items.len()
                        && input.items.iter().all(|value| value.revision >= 0),
                    "重复项目或版本无效",
                )?;
            }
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
                if let Some(channel) = &input.channel {
                    text(channel, 1, 40)?;
                }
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
