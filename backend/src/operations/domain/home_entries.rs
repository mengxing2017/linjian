use crate::business::{Result, require, text};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;

use super::operation_icons::{Tone, deserialize_tone};
use super::services::valid_short_link;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Carousel {
    pub autoplay: bool,
    pub interval_seconds: u8,
}

impl Default for Carousel {
    fn default() -> Self {
        Self {
            autoplay: true,
            interval_seconds: 5,
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    Image {
        asset_id: Option<Uuid>,
        description: String,
    },
    InternalPage {
        page: String,
        object_id: Option<Uuid>,
    },
    MiniProgram {
        short_link: String,
    },
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    pub id: Uuid,
    pub title: String,
    pub icon_key: String,
    #[serde(
        default,
        deserialize_with = "deserialize_tone",
        skip_serializing_if = "Option::is_none"
    )]
    pub icon_tone: Option<Option<Tone>>,
    pub promoted: bool,
    pub active: bool,
    pub starts_at: Option<DateTime<Utc>>,
    pub ends_at: Option<DateTime<Utc>>,
    pub action: Action,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub revision: i64,
    pub carousel: Carousel,
    pub items: Vec<Entry>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Preview {
    pub at: DateTime<Utc>,
    pub config: Config,
}

pub enum Command {
    Read,
    Publish(Config),
    Change { revision: i64, change: Change },
    Preview(Preview),
    Icons,
    Resolve { id: Uuid, revision: i64 },
}

pub enum Change {
    Create(Entry),
    Edit(Uuid, Entry),
    Status(Uuid, bool),
    Delete(Uuid),
    Order(Vec<Uuid>),
    Carousel(Carousel),
}

impl Command {
    pub fn is_read(&self) -> bool {
        !matches!(self, Self::Publish(_) | Self::Change { .. })
    }
}

impl Entry {
    pub fn scheduled(&self, at: DateTime<Utc>) -> bool {
        self.active
            && self.starts_at.is_none_or(|start| start <= at)
            && self.ends_at.is_none_or(|end| end > at)
    }

    pub fn validate(&mut self) -> Result<()> {
        let entry = self;
        require(!entry.id.is_nil(), "入口编号无效")?;
        require(
            !entry.title.chars().any(char::is_control),
            "名称不能含控制字符",
        )?;
        entry.title = text(&entry.title, 1, 8)?;
        require(
            icons().any(|icon| icon.key == entry.icon_key),
            "图标不在预置目录中",
        )?;
        require(
            entry
                .starts_at
                .zip(entry.ends_at)
                .is_none_or(|(start, end)| start < end),
            "结束时间必须晚于开始时间",
        )?;
        match &mut entry.action {
            Action::Image {
                asset_id,
                description,
            } => {
                require(
                    !entry.active || asset_id.is_some(),
                    "启用入口前请上传展示图片",
                )?;
                *description = text(description, 0, 255)?;
            }
            Action::InternalPage {
                page,
                object_id: None,
            } if !entry.active && matches!(page.as_str(), "feed" | "post") => {}
            Action::InternalPage { page, object_id } => require(
                page == "post" && object_id.is_some_and(|id| !id.is_nil()),
                "请选择目标帖子，首页目标已停用",
            )?,
            Action::MiniProgram { short_link } => {
                *short_link = short_link.trim().to_owned();
                require(
                    (!entry.active && short_link.is_empty()) || valid_short_link(short_link),
                    "请填写有效的微信小程序短链",
                )?;
            }
        }
        Ok(())
    }
}

impl Carousel {
    pub fn validate(&self) -> Result<()> {
        require(
            (3..=15).contains(&self.interval_seconds),
            "轮播间隔须为 3–15 秒",
        )
    }
}

impl Config {
    pub fn validate(&mut self) -> Result<()> {
        require(self.revision >= 0, "版本无效")?;
        self.carousel.validate()?;
        require(self.items.len() <= 100, "快捷入口数量不能超过 100 条")?;
        let mut ids = HashSet::new();
        for entry in &mut self.items {
            require(ids.insert(entry.id), "入口编号重复")?;
            entry.validate()?;
        }
        Ok(())
    }
}

#[derive(Serialize)]
pub struct Icon {
    pub key: &'static str,
    pub label: &'static str,
    pub group: &'static str,
    pub svg_path: &'static str,
}

pub fn icons() -> impl Iterator<Item = Icon> {
    include_str!("../../../assets/home-entry-icons.tsv")
        .lines()
        .filter_map(|line| {
            let mut fields = line.split('\t');
            Some(Icon {
                key: fields.next()?,
                label: fields.next()?,
                group: fields.next()?,
                svg_path: fields.next()?,
            })
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn validates_presets_interval_action_and_schedule() {
        let mut config = Config::default();
        let at = Utc::now();
        config.items.push(Entry {
            id: Uuid::new_v4(),
            title: " 市集 ".into(),
            icon_key: "gift".into(),
            icon_tone: None,
            promoted: true,
            active: true,
            starts_at: Some(at),
            ends_at: Some(at + chrono::Duration::seconds(1)),
            action: Action::Image {
                asset_id: Some(Uuid::new_v4()),
                description: String::new(),
            },
        });
        config.validate().unwrap();
        assert_eq!(config.items[0].title, "市集");
        assert!(config.items[0].scheduled(at));
        assert!(!config.items[0].scheduled(at + chrono::Duration::seconds(1)));
        assert_eq!(
            icons().map(|icon| icon.key).collect::<HashSet<_>>().len(),
            36
        );
        assert!(serde_json::from_value::<Action>(json!({"kind":"school_group"})).is_err());
        assert!(
            serde_json::from_value::<Action>(json!({"kind":"mini_program","version_id":null}))
                .is_err()
        );
        config.items[0].action = Action::InternalPage {
            page: "feed".into(),
            object_id: None,
        };
        assert!(config.validate().is_err());
        config.items[0].active = false;
        config.validate().unwrap();
        config.items[0].action = Action::MiniProgram {
            short_link: "https://example.com".into(),
        };
        assert!(config.validate().is_err());
        config.items[0].action = Action::MiniProgram {
            short_link: " mp://FixtureToken ".into(),
        };
        config.validate().unwrap();
        assert!(
            matches!(&config.items[0].action, Action::MiniProgram { short_link } if short_link == "mp://FixtureToken")
        );
        config.carousel.interval_seconds = 2;
        assert!(config.validate().is_err());
    }
}
