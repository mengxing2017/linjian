use crate::business::{Error, Result};
use ring::{
    aead,
    rand::{SecureRandom, SystemRandom},
};
use sha2::{Digest, Sha256};

fn key(secret: &str) -> Result<aead::LessSafeKey> {
    let bytes = Sha256::digest(format!("linjian:miniapp:refresh-result:v1:{secret}"));
    Ok(aead::LessSafeKey::new(
        aead::UnboundKey::new(&aead::AES_256_GCM, &bytes).map_err(|_| Error::Unavailable)?,
    ))
}

pub fn encrypt(secret: &str, value: &serde_json::Value) -> Result<Vec<u8>> {
    let mut nonce = [0; 12];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| Error::Unavailable)?;
    let mut body = serde_json::to_vec(value).map_err(|_| Error::Unavailable)?;
    key(secret)?
        .seal_in_place_append_tag(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::from(b"linjian:miniapp:refresh:v1"),
            &mut body,
        )
        .map_err(|_| Error::Unavailable)?;
    Ok([nonce.as_slice(), body.as_slice()].concat())
}

pub fn decrypt(secret: &str, bytes: &[u8]) -> Result<serde_json::Value> {
    if bytes.len() < 28 {
        return Err(Error::Unauthorized);
    }
    let nonce =
        aead::Nonce::try_assume_unique_for_key(&bytes[..12]).map_err(|_| Error::Unauthorized)?;
    let mut body = bytes[12..].to_vec();
    let plaintext = key(secret)?
        .open_in_place(
            nonce,
            aead::Aad::from(b"linjian:miniapp:refresh:v1"),
            &mut body,
        )
        .map_err(|_| Error::Unauthorized)?;
    serde_json::from_slice(plaintext).map_err(|_| Error::Unavailable)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binds_recoverable_result_to_refresh_secret() {
        let value = serde_json::json!({"refresh_token":"next"});
        let bytes = encrypt("old", &value).unwrap();
        assert_eq!(decrypt("old", &bytes).unwrap(), value);
        assert!(decrypt("different", &bytes).is_err());
        assert!(decrypt("old", &bytes[..20]).is_err());
        let mut tampered = bytes;
        tampered[13] ^= 1;
        assert!(decrypt("old", &tampered).is_err());
    }
}
