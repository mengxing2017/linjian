use crate::business::{Actor, Error, Result, SessionKind, require};
use serde::Deserialize;
use uuid::Uuid;

pub fn require_miniapp(actor: &Actor) -> Result<()> {
    if actor.session_kind != SessionKind::Miniapp {
        return Err(Error::Forbidden);
    }
    Ok(())
}

pub const NOTICE_VERSION: &str = "linjian-cancellation-v1";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChallengeInput {
    pub code: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CancelInput {
    pub challenge: String,
    pub request_key: Uuid,
    pub confirmation_text: String,
    pub notice_version: String,
}

impl CancelInput {
    pub fn validate(&self) -> Result<()> {
        super::miniapp::validate_secret(&self.challenge)?;
        require(
            self.confirmation_text.trim() == "确认注销",
            "请输入完整的确认注销",
        )?;
        require(
            self.notice_version == NOTICE_VERSION,
            "注销说明已更新，请重新阅读",
        )
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReceiptInput {
    pub challenge: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BlockInput {
    pub admin_password: String,
    pub account_id: Uuid,
    pub reason: String,
    pub confirmation_text: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RevokeInput {
    pub admin_password: String,
    pub revision: i64,
    pub reason: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn confirmation_requires_exact_text_current_notice_and_scoped_input() {
        let mut input = CancelInput {
            challenge: "ab".repeat(32),
            request_key: Uuid::new_v4(),
            confirmation_text: " 确认注销 ".into(),
            notice_version: NOTICE_VERSION.into(),
        };
        assert!(input.validate().is_ok());
        input.confirmation_text = "注销".into();
        assert!(input.validate().is_err());
        assert!(
            serde_json::from_value::<ChallengeInput>(
                serde_json::json!({"code":"code","account_id":Uuid::new_v4()})
            )
            .is_err()
        );
    }
}
