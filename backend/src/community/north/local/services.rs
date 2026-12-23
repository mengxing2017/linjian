use super::{
    account_notifications, cases, comments, content_preferences, hot_posts, interaction,
    notifications, post_commands, post_import, post_management, post_recommendation, posts,
    reviews, user_profiles,
};
use crate::statistics::north::local::Activity;

#[derive(Clone)]
pub struct Services<R> {
    pub account_notifications: account_notifications::Service<R>,
    pub cases: cases::Service<R>,
    pub comments: comments::Service<R>,
    pub content_preferences: content_preferences::Service<R>,
    pub hot_posts: hot_posts::Service<R>,
    pub interaction: interaction::Service<R>,
    pub notifications: notifications::Service<R>,
    pub post_commands: post_commands::Service<R>,
    pub post_import: post_import::Service<R>,
    pub post_management: post_management::Service<R>,
    pub post_recommendation: post_recommendation::Service<R>,
    pub posts: posts::Service<R>,
    pub reviews: reviews::Service<R>,
    pub user_profiles: user_profiles::Service<R>,
}

impl<R: Clone> Services<R> {
    pub fn new(store: R, activity: Activity) -> Self {
        Self {
            account_notifications: account_notifications::Service::new(store.clone()),
            cases: cases::Service::new(store.clone()),
            comments: comments::Service::new(store.clone(), activity.clone()),
            content_preferences: content_preferences::Service::new(store.clone()),
            hot_posts: hot_posts::Service::new(store.clone()),
            interaction: interaction::Service::new(store.clone()),
            notifications: notifications::Service::new(store.clone()),
            post_commands: post_commands::Service::new(store.clone(), activity.clone()),
            post_import: post_import::Service::new(store.clone()),
            post_management: post_management::Service::new(store.clone()),
            post_recommendation: post_recommendation::Service::new(store.clone()),
            posts: posts::Service::new(store.clone()),
            reviews: reviews::Service::new(store.clone()),
            user_profiles: user_profiles::Service::new(store.clone()),
        }
    }
}
