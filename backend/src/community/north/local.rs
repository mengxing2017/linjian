mod cases;
mod comments;
mod hot_posts;
mod interaction;
mod notifications;
mod post_commands;
mod post_import;
mod post_management;
mod post_recommendation;
pub mod post_seed;
mod posts;
mod reviews;

#[derive(Clone)]
pub struct Service<R>(pub R);

pub mod account_notifications;

mod content_preferences;

mod author_avatars;
mod user_profiles;
