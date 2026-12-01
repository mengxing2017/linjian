use crate::business::{Error, Result};

pub const CHARACTERS: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";
pub const TTL_SECONDS: i64 = 120;

pub fn normalize(value: Option<&str>) -> Result<String> {
    let value = value.unwrap_or("").trim();
    if value.is_empty() {
        return Err(Error::CaptchaRequired);
    }
    let code = value.to_ascii_uppercase();
    if code.len() != 4 || !code.bytes().all(|value| CHARACTERS.contains(&value)) {
        return Err(Error::CaptchaInvalid);
    }
    Ok(code)
}

pub fn valid_token(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|value| value.is_ascii_hexdigit())
}

pub struct Generated {
    pub token: String,
    pub image_data_url: String,
    pub answer: String,
}

pub struct Consumed {
    pub answer: String,
    pub expired: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_only_supported_ascii_answers() {
        assert_eq!(normalize(Some(" a7k9 ")).unwrap(), "A7K9");
        assert!(matches!(normalize(None), Err(Error::CaptchaRequired)));
        for value in ["Ａ7K9", "A7K", "A7K99", "A7I9", "A7 K"] {
            assert!(matches!(normalize(Some(value)), Err(Error::CaptchaInvalid)));
        }
        assert!(valid_token(&"a".repeat(64)));
        assert!(!valid_token(&"z".repeat(64)));
    }
}
