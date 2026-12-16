use crate::business::{Error, Result};
use ring::{
    aead, hmac,
    rand::{SecureRandom, SystemRandom},
};
use uuid::Uuid;

fn derived_key(name: &str, purpose: &[u8]) -> Result<hmac::Tag> {
    let value = std::env::var(name).map_err(|_| Error::Unavailable)?;
    let value = value.trim();
    if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(Error::Unavailable);
    }
    let root = (0..64)
        .step_by(2)
        .map(|offset| {
            u8::from_str_radix(&value[offset..offset + 2], 16).map_err(|_| Error::Unavailable)
        })
        .collect::<Result<Vec<_>>>()?;
    Ok(hmac::sign(
        &hmac::Key::new(hmac::HMAC_SHA256, &root),
        purpose,
    ))
}

pub fn digest(school: Uuid, value: &[u8]) -> Result<Vec<u8>> {
    let lookup = derived_key(
        "LINJIAN_IDENTITY_FINGERPRINT_KEYS",
        b"linjian:verification:student-number-lookup:v1",
    )?;
    let key = hmac::Key::new(hmac::HMAC_SHA256, lookup.as_ref());
    let mut context = hmac::Context::with_key(&key);
    context.update(b"linjian:verification:v1:");
    context.update(school.as_bytes());
    context.update(value);
    Ok(context.sign().as_ref().to_vec())
}

fn cipher() -> Result<aead::LessSafeKey> {
    let encryption = derived_key(
        "LINJIAN_PHONE_ENCRYPTION_KEY",
        b"linjian:verification:student-number-encryption:v1",
    )?;
    aead::UnboundKey::new(&aead::AES_256_GCM, encryption.as_ref())
        .map(aead::LessSafeKey::new)
        .map_err(|_| Error::Unavailable)
}

pub fn encrypt(id: Uuid, value: &str) -> Result<Vec<u8>> {
    let mut nonce = [0; 12];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| Error::Unavailable)?;
    let mut ciphertext = value.as_bytes().to_vec();
    cipher()?
        .seal_in_place_append_tag(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::from(id.as_bytes()),
            &mut ciphertext,
        )
        .map_err(|_| Error::Unavailable)?;
    Ok([nonce.as_slice(), ciphertext.as_slice()].concat())
}

pub fn decrypt(id: Uuid, mut value: Vec<u8>) -> Result<String> {
    let nonce = value
        .get(..12)
        .and_then(|value| value.try_into().ok())
        .ok_or(Error::Unavailable)?;
    let clear = cipher()?
        .open_in_place(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::from(id.as_bytes()),
            &mut value[12..],
        )
        .map_err(|_| Error::Unavailable)?;
    String::from_utf8(clear.to_vec()).map_err(|_| Error::Unavailable)
}
