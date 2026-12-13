use super::*;

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ShortcutIcon {
    Builtin {
        #[serde(deserialize_with = "known_icon")]
        name: String,
    },
}

fn known_icon<'de, D: serde::Deserializer<'de>>(input: D) -> std::result::Result<String, D::Error> {
    let name = String::deserialize(input)?;
    if icons::catalog().any(|icon| icon.name == name) {
        Ok(name)
    } else {
        Err(serde::de::Error::custom("未知的内置服务图标"))
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ShortcutAction {
    None,
    InternalPage {
        page: String,
        object_id: Option<Uuid>,
    },
    External {
        config: Box<TargetInput>,
    },
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ShortcutInput {
    pub revision: i64,
    pub title: String,
    pub subtitle: String,
    pub badge: String,
    pub image_ref: ShortcutIcon,
    pub note: Option<String>,
    pub action: ShortcutAction,
    pub active: bool,
    pub featured: bool,
    pub sort_order: i32,
    pub starts_at: Option<DateTime<Utc>>,
    pub ends_at: Option<DateTime<Utc>>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VisibilityInput {
    pub revision: i64,
    pub token: String,
    pub active: bool,
}
impl ShortcutInput {
    pub fn validate(&self) -> Result<()> {
        require(self.revision >= 0, "版本无效")?;
        text(&self.title, 1, 40)?;
        text(&self.subtitle, 0, 80)?;
        text(&self.badge, 0, 12)?;
        if let Some(note) = &self.note {
            text(note, 0, 1000)?;
        }
        require(
            self.starts_at
                .zip(self.ends_at)
                .is_none_or(|(start, end)| start < end),
            "时间范围无效",
        )?;
        match &self.action {
            ShortcutAction::InternalPage { page, object_id } => ResourceAction::InternalPage {
                page: page.clone(),
                object_id: *object_id,
            }
            .validate(),
            ShortcutAction::External { config } => {
                require(
                    matches!(config.action, ChannelAction::MiniProgram { .. }),
                    "只支持跳转第三方小程序",
                )?;
                require(
                    !config.promoted
                        && [
                            &config.purpose,
                            &config.disclosure,
                            &config.contact,
                            &config.complaint,
                        ]
                        .iter()
                        .all(|value| value.is_empty()),
                    "首期不支持推广或额外披露配置",
                )?;
                config.validate()
            }
            ShortcutAction::None => require(false, "请选择入口跳转目标"),
        }
    }
}

#[cfg(test)]
#[test]
fn service_icon_accepts_only_known_builtin_names() {
    use serde_json::{from_value, json};

    assert!(from_value::<ShortcutIcon>(json!({"kind":"builtin","name":"school"})).is_ok());
    for invalid in [
        json!({"kind":"builtin","name":"unknown"}),
        json!({"kind":"builtin","name":"school","url":"https://example.com/icon.png"}),
        json!({"kind":"asset","id":"36b05152-4140-4543-a39e-3d343dca3471"}),
    ] {
        assert!(from_value::<ShortcutIcon>(invalid).is_err());
    }
}
