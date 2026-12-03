//! Versioned public artwork shared by ordinary registration and simulated authors.
use crate::business::{Error, Result, require};
use ring::rand::{SecureRandom, SystemRandom};
pub const COUNT: u8 = 30;

#[derive(serde::Serialize)]
pub struct DefaultAvatar {
    pub id: String,
    pub url: String,
}

pub fn catalog() -> Result<Vec<DefaultAvatar>> {
    (0..COUNT)
        .map(|slot| {
            let id = key(slot)?;
            let url = url(&id)?;
            Ok(DefaultAvatar { id, url })
        })
        .collect()
}

const AVATARS: [&[u8]; COUNT as usize] = [
    include_bytes!("../../assets/simulated-avatars/student-avatar-01-default.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-02.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-03.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-04.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-05.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-06.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-07.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-08.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-09.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-10.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-11.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-12.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-13.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-14.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-15.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-16.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-17.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-18.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-19.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-20.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-21.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-22.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-23.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-24.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-25.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-26.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-27.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-28.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-29.png"),
    include_bytes!("../../assets/simulated-avatars/student-avatar-30.png"),
];

pub fn key(slot: u8) -> Result<String> {
    require(slot < COUNT, "内置头像无效")?;
    Ok(format!("student-v1-{:02}", slot + 1))
}
pub fn random_key() -> Result<String> {
    loop {
        let mut sample = [0_u8];
        SystemRandom::new()
            .fill(&mut sample)
            .map_err(|_| Error::Unavailable)?;
        if sample[0] < 240 {
            return key(sample[0] % COUNT);
        }
    }
}
pub fn url(key: &str) -> Result<String> {
    bytes(key)?;
    Ok(format!("/api/v1/miniapp/default-avatar-assets/{key}"))
}
pub fn bytes(key: &str) -> Result<&'static [u8]> {
    let slot = (0..COUNT)
        .find(|slot| format!("student-v1-{:02}", slot + 1) == key)
        .ok_or(Error::NotFound)?;
    Ok(AVATARS[usize::from(slot)])
}
pub fn avatar_png(slot: u8) -> Result<Vec<u8>> {
    Ok(bytes(&key(slot)?)?.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versioned_catalog_is_bounded_distinct_and_decodable() {
        let mut hashes = std::collections::HashSet::new();
        for slot in 0..COUNT {
            let key = key(slot).unwrap();
            let bytes = bytes(&key).unwrap();
            let image = image::load_from_memory(bytes).unwrap();
            assert_eq!((image.width(), image.height()), (128, 128));
            assert!(hashes.insert(crate::media::south::adapter::filesystem::digest(bytes)));
            assert!(url(&key).unwrap().ends_with(&key));
        }
        for invalid in [
            "student-v1-00",
            "student-v1-31",
            "../student-v1-01",
            "student-v1-1",
            "",
        ] {
            assert!(bytes(invalid).is_err());
        }
        assert!(key(COUNT).is_err());
        for _ in 0..100 {
            assert!(bytes(&random_key().unwrap()).is_ok());
        }
    }
}
