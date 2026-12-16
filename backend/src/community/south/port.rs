mod cases;
mod comments;
mod content_policy;
mod interaction;
mod notifications;
mod post_commands;
mod post_import;
mod post_management;
mod post_queries;
mod post_recommendation;
pub mod post_seed;
mod reviews;

pub use cases::CaseStore;
pub use comments::CommentStore;
pub use content_policy::ContentPolicy;
pub use interaction::InteractionStore;
pub use notifications::NotificationStore;
pub use post_commands::PostCommands;
pub use post_import::PostImportStore;
pub use post_management::PostManagementStore;
pub use post_queries::PostQueries;
pub use post_recommendation::PostRecommendationStore;
pub use reviews::ReviewStore;

mod account_notifications;
pub use account_notifications::{AccountNotificationStore, SchoolChangeResultWriter};

mod content_preferences;
pub use content_preferences::ContentPreferenceStore;

mod author_avatars;
pub use author_avatars::AuthorAvatarStore;
mod user_profiles;
pub use user_profiles::{UserAvatarStore, UserProfileStore};

pub trait HotRankingStore {
    fn display_hot_posts(
        &self,
        actor: &crate::business::Actor,
        school: uuid::Uuid,
        period: crate::community::domain::hot_posts::PeriodRequest,
        limit: Option<u8>,
    ) -> impl Future<
        Output = crate::business::Result<crate::community::domain::hot_posts::HotPostsResult>,
    > + Send;

    fn manage_hot_ranking(
        &self,
        actor: &crate::business::Actor,
        school: uuid::Uuid,
        command: crate::community::domain::hot_posts::AdminCommand,
    ) -> impl Future<Output = crate::business::Result<serde_json::Value>> + Send;
}
