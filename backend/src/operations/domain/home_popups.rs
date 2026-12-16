use super::{Query, ResourceAction};
use crate::business::{Result, require, text};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Configuration {
    pub style: String,
    pub title: String,
    pub content: String,
    pub image_asset_id: Option<Uuid>,
    pub alt: String,
    pub action_label: String,
    pub action: ResourceAction,
    pub priority: i32,
    pub sort_order: i32,
    pub starts_at: Option<DateTime<Utc>>,
    pub ends_at: Option<DateTime<Utc>>,
    pub strategy: String,
    pub interval_days: i32,
}

impl Configuration {
    pub fn validate(&mut self) -> Result<()> {
        self.title = text(&self.title, 1, 100)?;
        self.content = text(&self.content, usize::from(self.style == "text"), 2000)?;
        self.alt = text(&self.alt, usize::from(self.style == "poster"), 255)?;
        self.action_label = text(&self.action_label, 0, 32)?;
        require(
            matches!(self.style.as_str(), "text" | "poster" | "qrcode"),
            "内容样式无效",
        )?;
        require(
            (self.style == "text") == self.image_asset_id.is_none(),
            "请选择与内容样式对应的图片",
        )?;
        require(
            matches!(
                self.strategy.as_str(),
                "always" | "daily" | "interval" | "once" | "manual"
            ),
            "展示频率无效",
        )?;
        require(
            (1..=365).contains(&self.interval_days),
            "间隔天数须为1至365",
        )?;
        require(
            self.starts_at
                .zip(self.ends_at)
                .is_none_or(|(start, end)| start < end),
            "结束时间须晚于开始时间",
        )?;
        self.action.validate()
    }

    pub fn legacy_qrcode(&self) -> bool {
        self.style == "qrcode" && matches!(self.action, ResourceAction::None {})
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    pub revision: i64,
    pub configuration: Configuration,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Publish {
    pub revision: i64,
    pub remind_again: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Visibility {
    pub revision: i64,
    pub active: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Event {
    pub event_id: Uuid,
    pub resource_id: Uuid,
    pub publication: i64,
    pub attempt_id: Uuid,
    pub entry: String,
    pub event_type: String,
}

pub enum Command {
    List(Query),
    Get(Uuid),
    Statistics(Uuid),
    Draft(Option<Uuid>, Draft),
    Publish(Uuid, Publish),
    Visibility(Uuid, Visibility),
    Delete(Uuid, i64),
    Preview(DateTime<Utc>),
    Event(Event),
}

impl Command {
    pub fn is_read(&self) -> bool {
        matches!(
            self,
            Self::List(_) | Self::Get(_) | Self::Statistics(_) | Self::Preview(_)
        )
    }
}
