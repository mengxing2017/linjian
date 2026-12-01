use crate::business::{Error, Result};
use ring::hmac;
use std::collections::BTreeMap;

pub struct Fingerprints {
    keys: BTreeMap<String, Vec<u8>>,
}

impl Fingerprints {
    pub fn from_env() -> Result<Self> {
        let value =
            std::env::var("LINJIAN_IDENTITY_FINGERPRINT_KEYS").map_err(|_| Error::Unavailable)?;
        Self::parse(&value)
    }

    pub fn parse(value: &str) -> Result<Self> {
        let encoded: BTreeMap<String, String> =
            serde_json::from_str(value).map_err(|_| Error::Unavailable)?;
        if encoded.is_empty() || encoded.len() > 8 {
            return Err(Error::Unavailable);
        }
        let mut keys = BTreeMap::new();
        for (version, hex) in encoded {
            if version.is_empty()
                || version.len() > 64
                || !version
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
                || hex.len() != 64
                || !hex.bytes().all(|byte| byte.is_ascii_hexdigit())
            {
                return Err(Error::Unavailable);
            }
            let bytes = (0..64)
                .step_by(2)
                .map(|offset| {
                    u8::from_str_radix(&hex[offset..offset + 2], 16).map_err(|_| Error::Unavailable)
                })
                .collect::<Result<Vec<_>>>()?;
            keys.insert(version, bytes);
        }
        Ok(Self { keys })
    }

    pub fn all(&self, app: &str, openid: &str) -> Vec<(String, String)> {
        let input = serde_json::json!(["linjian:registration-identity:v1", app, "openid", openid])
            .to_string();
        self.keys
            .iter()
            .map(|(version, key)| {
                let signed = hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, key), input.as_bytes());
                (
                    version.clone(),
                    signed
                        .as_ref()
                        .iter()
                        .map(|byte| format!("{byte:02x}"))
                        .collect(),
                )
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fingerprints_are_versioned_and_app_scoped() {
        let keys = Fingerprints::parse(
            &serde_json::json!({"v1":"ab".repeat(32),"v2":"cd".repeat(32)}).to_string(),
        )
        .unwrap();
        assert_eq!(keys.all("app", "user").len(), 2);
        assert_ne!(keys.all("app", "user"), keys.all("other", "user"));
        assert_ne!(keys.all("ab", "c"), keys.all("a", "bc"));
        assert!(Fingerprints::parse("{}").is_err());
    }
}
