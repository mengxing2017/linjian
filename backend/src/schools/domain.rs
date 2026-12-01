use serde::{Deserialize, Serialize};
use uuid::Uuid;
pub mod blocked_words;
pub mod permissions;
pub mod school_recommendations;
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ImageRef {
    Asset { id: Uuid },
}
pub fn https(url: &str) -> bool {
    !url.chars()
        .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
        && url::Url::parse(url).is_ok_and(|u| {
            u.scheme() == "https"
                && u.host_str().is_some()
                && u.username().is_empty()
                && u.password().is_none()
        })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn obsolete_image_references_are_rejected() {
        let id = Uuid::new_v4();
        for v in [
            serde_json::json!({"kind":"external","url":"https://example.test/image"}),
            serde_json::json!({"kind":"school_media","school_id":id,"id":id}),
        ] {
            assert!(serde_json::from_value::<ImageRef>(v).is_err());
        }
        assert!(
            serde_json::from_value::<ImageRef>(serde_json::json!({"kind":"asset","id":id})).is_ok()
        );
    }
    #[test]
    fn actions_are_explicit_and_links_cannot_escape() {
        for bad in [
            "//evil.test",
            "https://good.test@evil.test",
            "https://good.test\\evil",
            "/api/v1/schools/other/media/x",
        ] {
            assert!(!https(bad));
        }
        assert!(
            serde_json::from_value::<crate::operations::domain::ResourceAction>(
                serde_json::json!({"kind":"internal_page","page":"/arbitrary","object_id":null})
            )
            .unwrap()
            .validate()
            .is_err()
        );
        assert!(
            serde_json::from_value::<crate::operations::domain::ResourceAction>(
                serde_json::json!({"kind":"none","url":"x"})
            )
            .is_err()
        );
    }
}

pub mod profile;

pub mod home_menu;
