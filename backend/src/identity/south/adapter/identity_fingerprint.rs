use crate::business::{Error, Result};
use ring::hmac;

pub const VERSION: &str = "v1";

pub struct Fingerprint {
    key: Vec<u8>,
}

impl Fingerprint {
    pub fn from_env() -> Result<Self> {
        let value = crate::config::optional_env("LINJIAN_IDENTITY_FINGERPRINT_KEYS")
            .map_err(Error::Configuration)?
            .ok_or_else(|| {
                Error::Configuration("LINJIAN_IDENTITY_FINGERPRINT_KEYS is required for identity fingerprint operations; set a single 64-character hexadecimal key".into())
            })?;
        Self::parse(&value)
    }

    pub fn parse(value: &str) -> Result<Self> {
        Self::parse_configuration(value).map_err(Error::Configuration)
    }

    pub(crate) fn parse_configuration(value: &str) -> std::result::Result<Self, String> {
        let invalid = || {
            "LINJIAN_IDENTITY_FINGERPRINT_KEYS: expected a single 64-character hexadecimal key; JSON configuration is not supported".to_owned()
        };
        let value = value.trim();
        if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(invalid());
        }
        let key = (0..64)
            .step_by(2)
            .map(|offset| u8::from_str_radix(&value[offset..offset + 2], 16).map_err(|_| invalid()))
            .collect::<std::result::Result<Vec<_>, String>>()?;
        Ok(Self { key })
    }

    pub fn sign(&self, app: &str, openid: &str) -> String {
        let input = serde_json::json!(["linjian:registration-identity:v1", app, "openid", openid])
            .to_string();
        let signed = hmac::sign(
            &hmac::Key::new(hmac::HMAC_SHA256, &self.key),
            input.as_bytes(),
        );
        signed
            .as_ref()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fingerprints_are_key_and_app_scoped() {
        let key = Fingerprint::parse(&"ab".repeat(32)).unwrap();
        let other = Fingerprint::parse(&"cd".repeat(32)).unwrap();
        assert_eq!(key.sign("app", "user").len(), 64);
        assert_ne!(key.sign("app", "user"), key.sign("other", "user"));
        assert_ne!(key.sign("ab", "c"), key.sign("a", "bc"));
        assert_ne!(key.sign("app", "user"), other.sign("app", "user"));
    }

    #[test]
    fn hex_key_accepts_case_and_surrounding_whitespace() {
        let mixed = Fingerprint::parse(&format!("  {}\n", "aB".repeat(32))).unwrap();
        let lower = Fingerprint::parse(&"ab".repeat(32)).unwrap();
        assert_eq!(mixed.sign("app", "user"), lower.sign("app", "user"));
    }

    #[test]
    fn configuration_errors_identify_variable_without_disclosing_values() {
        for invalid in [
            String::new(),
            "ab".repeat(31),
            "ab".repeat(33),
            "gg".repeat(32),
            "not-json-secret".to_owned(),
            "{}".to_owned(),
            "[]".to_owned(),
            serde_json::json!({"v1": "ab".repeat(32)}).to_string(),
            serde_json::json!({"v1": "ab".repeat(32), "v2": "cd".repeat(32)}).to_string(),
            serde_json::json!({"v1": "private-invalid-key"}).to_string(),
        ] {
            let error = Fingerprint::parse_configuration(&invalid).err().unwrap();
            assert!(error.contains("LINJIAN_IDENTITY_FINGERPRINT_KEYS"));
            assert!(error.contains("64"));
            if !invalid.is_empty() {
                assert!(!error.contains(&invalid));
            }
            assert!(
                matches!(Fingerprint::parse(&invalid), Err(Error::Configuration(message)) if message.contains("LINJIAN_IDENTITY_FINGERPRINT_KEYS"))
            );
        }
    }
}
