mod cases;
mod comment_likes;
mod comment_threads;
mod comments;
mod content_policy;
mod decisions;
mod hot_posts;
mod hot_ranking_admin;
mod interaction;
mod notifications;
mod post_cached_reads;
mod post_commands;
mod post_content;
mod post_import;
mod post_management;
mod post_order;
mod post_queries;
mod post_read_cache;
mod post_recommendation;
mod post_search;
pub mod post_seed;
mod report_workbench;
mod reviews;
use crate::business::{Actor, Error, Page, Result, require};
use crate::community::domain::{CommentInput, PostInput};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;
#[derive(Clone)]
pub struct Repository(
    pub PgPool,
    hot_posts::RankingCache,
    Option<post_read_cache::Cache>,
);

pub use post_read_cache::Settings as PostReadCacheSettings;

impl Repository {
    pub fn new(pool: PgPool) -> Self {
        Self::with_post_cache(pool, PostReadCacheSettings::Off)
    }

    pub fn with_post_cache(pool: PgPool, settings: PostReadCacheSettings) -> Self {
        Self(
            pool,
            hot_posts::ranking_cache(),
            post_read_cache::Cache::new(settings),
        )
    }
}

mod account_notifications;

mod content_preferences;

mod author_avatars;
pub use author_avatars::AuthorAvatarRepository;
mod user_profiles;
