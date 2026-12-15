use super::*;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ChannelAction {
    MiniProgram { short_link: String },
    WebView { url: String },
    CopyLink { url: String },
    QrCode { asset_id: Uuid },
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct TargetInput {
    pub action: ChannelAction,
}
impl TargetInput {
    pub fn mini_program_link(&self) -> Option<&str> {
        match &self.action {
            ChannelAction::MiniProgram { short_link } if valid_short_link(short_link) => {
                Some(short_link)
            }
            _ => None,
        }
    }

    pub fn validate(&self) -> Result<()> {
        match &self.action {
            ChannelAction::MiniProgram { short_link } => {
                require(valid_short_link(short_link), "微信小程序短链无效")?;
            }
            ChannelAction::WebView { url } | ChannelAction::CopyLink { url } => https_url(url)?,
            ChannelAction::QrCode { .. } => {}
        }
        Ok(())
    }
}

pub(in crate::operations) fn valid_short_link(link: &str) -> bool {
    link == link.trim()
        && link.chars().count() <= 4096
        && !link.chars().any(char::is_control)
        && (link
            .strip_prefix("mp://")
            .is_some_and(valid_short_link_token)
            || link
                .strip_prefix("#小程序://")
                .and_then(|value| value.rsplit_once('/'))
                .is_some_and(|(name, token)| {
                    !name.trim().is_empty() && valid_short_link_token(token)
                }))
}

fn valid_short_link_token(token: &str) -> bool {
    !token.is_empty()
        && token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_native_short_links_and_rejects_other_destinations() {
        for link in ["mp://FixtureToken", "#小程序://校园 图书馆/Fixture_Token-2"] {
            assert!(valid_short_link(link));
        }
        for link in [
            "mp://",
            "#小程序://校园图书馆/",
            "#小程序:///Token",
            "https://wxaurl.cn/Token",
            "mp://Token\n",
            "mp://Token?x=y",
        ] {
            assert!(!valid_short_link(link));
        }
        assert!(
            serde_json::from_value::<ChannelAction>(serde_json::json!({
                "kind": "mini_program", "app_id": "wx1234567890abcdef", "path": "pages/index"
            }))
            .is_err()
        );
    }
}
