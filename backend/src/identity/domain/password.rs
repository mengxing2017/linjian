use crate::business::{Result, require};

pub fn validate(password: &str) -> Result<()> {
    require((12..=128).contains(&password.len()), "密码须为 12–128 字节")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_password_limits_are_bytes_not_characters() {
        assert!(validate(&"x".repeat(11)).is_err());
        assert!(validate(&"x".repeat(12)).is_ok());
        assert!(validate(&"x".repeat(128)).is_ok());
        assert!(validate(&"x".repeat(129)).is_err());
        assert!(validate(&"密".repeat(4)).is_ok());
        assert!(validate(&"密".repeat(43)).is_err());
    }
}
