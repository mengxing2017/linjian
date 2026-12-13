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
pub struct TargetInput {
    pub school_ids: Option<Vec<Uuid>>,
    pub promoted: bool,
    pub provider: String,
    pub purpose: String,
    pub disclosure: String,
    pub contact: String,
    pub complaint: String,
    pub action: ChannelAction,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DecisionInput {
    pub entry_id: Uuid,
    pub entry_revision: i64,
    pub revision: i64,
    pub decision: String,
    pub reason: String,
}
impl TargetInput {
    pub fn validate(&self) -> Result<()> {
        require(
            self.school_ids
                .as_ref()
                .is_none_or(|ids| !ids.is_empty() && ids.len() <= 200),
            "目标学校范围过多",
        )?;
        for value in [
            &self.provider,
            &self.purpose,
            &self.disclosure,
            &self.contact,
            &self.complaint,
        ] {
            text(value, 0, 2000)?;
        }
        text(&self.provider, 1, 2000)?;
        match &self.action {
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
        Ok(())
    }
}
