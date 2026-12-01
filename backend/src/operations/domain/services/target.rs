use super::*;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ChannelAction {
    MiniProgram { app_id: String, path: String },
    WebView { url: String },
    CopyLink { url: String },
    QrCode { asset_id: Uuid },
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Channel {
    pub key: String,
    pub label: String,
    pub action: ChannelAction,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct TargetInput {
    #[serde(default)]
    pub school_ids: Vec<Uuid>,
    pub partner_id: Option<Uuid>,
    pub cooperation_id: Option<Uuid>,
    pub revision: i64,
    pub name: String,
    pub provider: String,
    pub purpose: String,
    pub disclosure: String,
    pub contact: String,
    pub complaint: String,
    pub authorization: String,
    pub qualification: String,
    pub channels: Vec<Channel>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DecisionInput {
    pub target_id: Option<Uuid>,
    pub target_revision: Option<i64>,
    pub revision: i64,
    pub decision: String,
    pub reason: String,
}
impl TargetInput {
    pub fn validate(&self) -> Result<()> {
        require(self.revision >= 0, "版本无效")?;
        require(self.school_ids.len() <= 200, "目标学校范围过多")?;
        for value in [
            &self.name,
            &self.provider,
            &self.purpose,
            &self.disclosure,
            &self.contact,
            &self.complaint,
            &self.authorization,
            &self.qualification,
        ] {
            text(value, 1, 2000)?;
        }
        require(
            !self.channels.is_empty() && self.channels.len() <= 8,
            "须配置一至八个服务渠道",
        )?;
        let mut keys = std::collections::BTreeSet::new();
        for channel in &self.channels {
            require(
                !channel.key.is_empty()
                    && channel.key.len() <= 40
                    && channel
                        .key
                        .bytes()
                        .all(|value| value.is_ascii_alphanumeric() || value == b'_')
                    && keys.insert(&channel.key),
                "渠道标识无效或重复",
            )?;
            text(&channel.label, 1, 40)?;
            match &channel.action {
                ChannelAction::MiniProgram { app_id, path } => {
                    require(
                        app_id.len() == 18
                            && app_id.starts_with("wx")
                            && app_id[2..].bytes().all(|value| value.is_ascii_hexdigit()),
                        "小程序 AppID 无效",
                    )?;
                    require(
                        path.len() <= 1024
                            && path.starts_with("pages/")
                            && !path.contains(['#', '\\', '\n', '\r'])
                            && !path.contains(".."),
                        "小程序路径无效",
                    )?;
                }
                ChannelAction::WebView { url } | ChannelAction::CopyLink { url } => https_url(url)?,
                ChannelAction::QrCode { .. } => {}
            }
        }
        Ok(())
    }
}
