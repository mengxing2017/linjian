use crate::{
    business::{Actor, Page, Result},
    community::domain::user_profile::{ProfileList, SetProfilePreferences, UserProfile},
};
use serde_json::Value;
use uuid::Uuid;

pub trait UserProfileStore: Clone + Send + Sync + 'static {
    fn user_profile(
        &self,
        actor: &Actor,
        school: Uuid,
        user: Uuid,
    ) -> impl std::future::Future<Output = Result<UserProfile>> + Send;
    fn user_profile_list(
        &self,
        actor: &Actor,
        school: Uuid,
        user: Uuid,
        kind: ProfileList,
        page: Page,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn set_profile_preferences(
        &self,
        actor: &Actor,
        school: Uuid,
        input: SetProfilePreferences,
    ) -> impl std::future::Future<Output = Result<UserProfile>> + Send;
}

pub trait UserAvatarStore: Clone + Send + Sync + 'static {
    fn user_avatar(
        &self,
        actor: &Actor,
        school: Uuid,
        user: Uuid,
        version: &str,
    ) -> impl std::future::Future<Output = Result<(String, Vec<u8>)>> + Send;
}
