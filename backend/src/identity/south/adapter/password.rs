use crate::{
    business::{Error, Result},
    identity::south::port::PasswordEngine,
};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};

#[derive(Clone)]
pub struct Argon2Passwords;

impl PasswordEngine for Argon2Passwords {
    fn hash(&self, password: &str) -> Result<String> {
        let salt = SaltString::encode_b64(uuid::Uuid::new_v4().as_bytes()).expect("UUID salt");
        Ok(Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map_err(|_| Error::Unavailable)?
            .to_string())
    }

    fn verify(&self, password: &str, hash: &str) -> Result<bool> {
        let parsed = PasswordHash::new(hash).map_err(|_| Error::Unavailable)?;
        match Argon2::default().verify_password(password.as_bytes(), &parsed) {
            Ok(()) => Ok(true),
            Err(argon2::password_hash::Error::Password) => Ok(false),
            Err(_) => Err(Error::Unavailable),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn existing_hash_encoding_and_parameters_are_preserved() {
        let passwords = Argon2Passwords;
        let salt = SaltString::encode_b64(b"existing-salt-123").unwrap();
        let existing = Argon2::default()
            .hash_password(b"existing-password", &salt)
            .unwrap()
            .to_string();
        assert!(passwords.verify("existing-password", &existing).unwrap());
        assert!(!passwords.verify("incorrect-password", &existing).unwrap());
        assert!(matches!(
            passwords.verify("existing-password", "invalid-hash"),
            Err(Error::Unavailable)
        ));
        let generated = passwords.hash("new-password-123").unwrap();
        assert!(generated.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"));
        assert!(passwords.verify("new-password-123", &generated).unwrap());
    }

    #[test]
    fn verification_does_not_apply_new_password_length_policy() {
        let passwords = Argon2Passwords;
        let hash = passwords.hash("short").unwrap();
        assert!(passwords.verify("short", &hash).unwrap());
    }
}
