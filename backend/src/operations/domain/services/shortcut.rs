use super::*;

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ShortcutAction {
    None,
    InternalPage {
        page: String,
        object_id: Option<Uuid>,
    },
    TargetChannel {
        version_id: Uuid,
        channel: String,
    },
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ShortcutInput {
    pub revision: i64,
    pub title: String,
    pub subtitle: String,
    pub badge: String,
    pub image_ref: ImageRef,
    pub category_id: Option<Uuid>,
    pub cooperation_id: Option<Uuid>,
    pub action: ShortcutAction,
    pub active: bool,
    pub featured: bool,
    pub sort_order: i32,
    pub starts_at: Option<DateTime<Utc>>,
    pub ends_at: Option<DateTime<Utc>>,
}
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Presentation {
    #[serde(
        default,
        deserialize_with = "category_overlay",
        skip_serializing_if = "Option::is_none"
    )]
    pub category_id: Option<Option<Uuid>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub badge: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_ref: Option<ImageRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub featured: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort_order: Option<i32>,
}
fn category_overlay<'de, Deserializer: serde::Deserializer<'de>>(
    deserializer: Deserializer,
) -> std::result::Result<Option<Option<Uuid>>, Deserializer::Error> {
    Ok(Some(Option::<Uuid>::deserialize(deserializer)?))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OverrideInput {
    pub revision: i64,
    pub token: String,
    pub presentation: Presentation,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BatchInput {
    pub token: String,
    pub items: Vec<BatchItem>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BatchItem {
    pub id: Uuid,
    pub revision: i64,
    pub active: Option<bool>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DraftPreviewInput {
    pub token: String,
    pub at: DateTime<Utc>,
    pub resource_id: Option<Uuid>,
    pub platform_default: bool,
    pub draft: ShortcutInput,
}
impl ShortcutInput {
    pub fn validate(&self) -> Result<()> {
        require(self.revision >= 0, "版本无效")?;
        text(&self.title, 1, 40)?;
        text(&self.subtitle, 0, 80)?;
        text(&self.badge, 0, 12)?;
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
            ShortcutAction::TargetChannel { channel, .. } => {
                text(channel, 1, 40)?;
                Ok(())
            }
            ShortcutAction::None => Ok(()),
        }
    }
}
