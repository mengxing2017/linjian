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
    pub expected_source_account_id: Uuid,
    pub evidence_ref: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GovernanceQuery {
    #[serde(default = "first_page")]
    pub page: i64,
    pub record_id: Option<Uuid>,
    pub account_id: Option<Uuid>,
    pub nickname: Option<String>,
    pub status: Option<String>,
    pub phase: Option<String>,
}

fn first_page() -> i64 {
    1
}

impl GovernanceQuery {
    pub fn validate(&self, blocks: bool) -> Result<()> {
        require((1..=10000).contains(&self.page), "页码无效")?;
        require(
            [
                self.record_id.is_some(),
                self.account_id.is_some(),
                self.nickname.is_some(),
            ]
            .into_iter()
            .filter(|present| *present)
            .count()
                <= 1,
            "每次只能选择一种查找方式",
        )?;
        if blocks {
            require(self.phase.is_none(), "禁令查询不支持清理阶段")?;
            require(
                matches!(
                    self.status.as_deref(),
                    None | Some("active" | "revoked" | "expired")
                ),
                "禁令状态无效",
            )?;
            if let Some(nickname) = &self.nickname {
                crate::business::text(nickname, 1, 64)?;
                require(!nickname.chars().any(char::is_control), "昵称查询无效")?;
            }
        } else {
            require(
                self.nickname.is_none() && self.status.is_none(),
                "注销复核不支持昵称或禁令状态查询",
            )?;
            require(
                matches!(
                    self.phase.as_deref(),
                    None | Some("processing" | "manual_review" | "completed")
                ),
                "清理阶段无效",
            )?;
        }
        Ok(())
    }
}

impl RevokeInput {
    pub fn validate(&self) -> Result<()> {
        crate::business::text(&self.reason, 1, 500)?;
        let evidence = self.evidence_ref.trim().as_bytes();
        require(
            (1..=80).contains(&evidence.len())
                && evidence[0].is_ascii_alphanumeric()
                && evidence
                    .iter()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"._-/".contains(byte)),
            "请输入有效的处置依据编号",
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn governance_lookup_and_revoke_require_explicit_valid_inputs() {
        let account = Uuid::new_v4();
        let parsed = |input| serde_json::from_value::<GovernanceQuery>(input).unwrap();
        assert!(
            parsed(serde_json::json!({"account_id":account,"status":"active"}))
                .validate(true)
                .is_ok()
        );
        assert!(
            parsed(serde_json::json!({"account_id":account,"nickname":"同名"}))
                .validate(true)
                .is_err()
        );
        assert!(
            parsed(serde_json::json!({"nickname":"同名"}))
                .validate(false)
                .is_err()
        );
        assert!(
            parsed(serde_json::json!({"record_id":account,"phase":"manual_review"}))
                .validate(false)
                .is_ok()
        );
        assert!(
            serde_json::from_value::<RevokeInput>(
                serde_json::json!({"admin_password":"password","revision":1,"reason":"原因"})
            )
            .is_err()
        );
        let mut revoke = RevokeInput {
            admin_password: String::new(),
            revision: 1,
            reason: "原因".into(),
            expected_source_account_id: account,
            evidence_ref: "AP-231".into(),
        };
        assert!(revoke.validate().is_ok());
        revoke.evidence_ref = "invalid reference".into();
        assert!(revoke.validate().is_err());
    }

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
