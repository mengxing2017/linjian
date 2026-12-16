use crate::business::{Page, Result, require};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LikesVisibility {
    Private,
    Public,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetProfilePreferences {
    pub likes_visibility: LikesVisibility,
    pub revision: i64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ProfileStats {
    pub post_count: u64,
    pub collection_count: u64,
    pub received_like_count: u64,
    pub received_collect_count: u64,
    pub following_count: u64,
    pub follower_count: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ProfileViewer {
    pub is_self: bool,
    pub following: bool,
    pub followed_by: bool,
    pub can_follow: bool,
    pub can_view_likes: bool,
    pub likes_visibility: LikesVisibility,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct UserProfile {
    #[serde(skip_serializing)]
    pub calculated_at: Option<chrono::DateTime<chrono::Utc>>,
    pub id: Uuid,
    pub school_id: Uuid,
    pub nickname: String,
    pub school_name: String,
    pub avatar_url: Option<String>,
    pub avatar_version: Option<String>,
    #[serde(default, skip_serializing)]
    pub verification_badges: Vec<String>,
    pub stats: ProfileStats,
    pub viewer: ProfileViewer,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_revision: Option<i64>,
}

#[derive(Clone, Copy)]
pub enum ProfileList {
    Posts,
    Comments,
    Likes,
    Following,
    Followers,
}

pub fn profile_page(mut page: Page, relations: bool) -> Result<Page> {
    require(
        page.status.is_none()
            && page.visibility.is_none()
            && page.mine.is_none()
            && page.kind.is_none()
            && page.tag.is_none()
            && (relations || page.search.is_none()),
        "主页查询参数无效",
    )?;
    page.page_size = Some(page.page_size.unwrap_or(20));
    require(page.page_size.unwrap_or(0) <= 50, "每页最多 50 条")?;
    page.bounds()?;
    page.search = super::post_search::normalize(page.search.as_deref())?;
    Ok(page)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_fixture_is_a_safe_projection() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../api-contract/fixtures/community-user-profile.json"
        ))
        .unwrap();
        let mut attributes = fixture["data"]["attributes"].clone();
        attributes["id"] = fixture["data"]["id"].clone();
        let profile: UserProfile = serde_json::from_value(attributes.clone()).unwrap();
        assert_eq!(serde_json::to_value(profile).unwrap(), attributes);
        assert!(attributes.get("mobile").is_none());
        assert!(
            profile_page(
                Page {
                    page_size: Some(51),
                    ..Default::default()
                },
                false
            )
            .is_err()
        );
        assert!(
            profile_page(
                Page {
                    mine: Some(true),
                    ..Default::default()
                },
                false
            )
            .is_err()
        );
    }
}
