use super::Service;
use crate::{
    business::{Actor, Page, Result, require},
    community::{
        domain::user_profile::{ProfileList, SetProfilePreferences, UserProfile, profile_page},
        south::port::{UserAvatarStore, UserProfileStore},
    },
};
use serde_json::Value;
use uuid::Uuid;

impl<R: UserProfileStore> Service<R> {
    pub async fn user_profile(
        &self,
        actor: &Actor,
        school: Uuid,
        user: Uuid,
    ) -> Result<UserProfile> {
        actor.authorize(school, "member")?;
        self.0.user_profile(actor, school, user).await
    }
    pub async fn user_profile_list(
        &self,
        actor: &Actor,
        school: Uuid,
        user: Uuid,
        kind: ProfileList,
        page: Page,
    ) -> Result<Vec<Value>> {
        actor.authorize(school, "member")?;
        let page = profile_page(
            page,
            matches!(kind, ProfileList::Following | ProfileList::Followers),
        )?;
        self.0
            .user_profile_list(actor, school, user, kind, page)
            .await
    }
    pub async fn set_profile_preferences(
        &self,
        actor: &Actor,
        school: Uuid,
        input: SetProfilePreferences,
    ) -> Result<UserProfile> {
        actor.authorize(school, "member")?;
        require(input.revision >= 0, "偏好版本无效")?;
        self.0.set_profile_preferences(actor, school, input).await
    }
}

impl<R: UserAvatarStore> Service<R> {
    pub async fn user_avatar(
        &self,
        actor: &Actor,
        school: Uuid,
        user: Uuid,
        version: &str,
    ) -> Result<(String, Vec<u8>)> {
        actor.authorize(school, "member")?;
        self.0.user_avatar(actor, school, user, version).await
    }
}
