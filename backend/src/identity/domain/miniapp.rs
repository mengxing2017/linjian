use crate::business::{Result, require};
use serde::Deserialize;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Refresh {
    pub refresh_token: String,
    pub request_key: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Logout {
    pub refresh_token: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reauthenticate {
    pub refresh_token: String,
    pub request_key: Uuid,
    pub code: String,
}

pub fn validate_secret(value: &str) -> Result<()> {
    require(
        value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit()),
        "会话凭据不合法",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_credentials_and_rejects_spoofed_identity() {
        assert!(validate_secret(&"a".repeat(64)).is_ok());
        for value in ["a".repeat(63), "x".repeat(64), "a".repeat(65)] {
            assert!(validate_secret(&value).is_err());
        }
        assert!(serde_json::from_value::<Refresh>(serde_json::json!({
            "refresh_token":"a".repeat(64), "request_key":Uuid::new_v4(), "account_id":Uuid::new_v4()
        })).is_err());
    }
}
