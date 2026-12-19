mod post_management;
pub mod post_seed;
use crate::{
    bootstrap::Application,
    business::{Actor, Decision, Page, Result},
    community::domain::{CommentInput, CreatePostInput, UpdatePostInput},
    http::jsonapi::{ApiResponse, ExpectedRevision, Input, collection, completed, resource},
};
use axum::{
    Router,
    extract::{Path, Query, State},
    routing::{delete, get, post, put},
};
use uuid::Uuid;
mod account_notifications;
mod cases;
mod comments;
mod interaction;
mod notifications;
mod posts;
mod reviews;
mod user_profiles;
use cases::{case, cases, resolve};
use comments::{
    all_comments, comment, comment_context, comment_replies, comment_threads, comment_visibility,
    comments, delete_comment,
};
use interaction::{follow, follows, interaction_state, reaction, reactions};
use notifications::{notices, notification_summary, read};
use posts::{create, delete_post, detail, post_summaries, posts, update};
use reviews::{moderate, moderate_comment, review, reviews};

pub fn router() -> Router<Application> {
    Router::new()
        .merge(content_preferences::router())
        .merge(author_avatars::router())
        .merge(user_profiles::router())
        .route(
            "/api/v1/miniapp/notifications",
            get(account_notifications::account_notices),
        )
        .route(
            "/api/v1/miniapp/notification-summary",
            get(account_notifications::account_summary),
        )
        .route(
            "/api/v1/miniapp/notifications/read-all",
            post(account_notifications::account_read_all),
        )
        .route(
            "/api/v1/miniapp/notifications/{id}/read",
            post(account_notifications::account_read),
        )
        .route(
            "/api/v1/miniapp/notifications/{id}",
            delete(account_notifications::account_delete),
        )
        .merge(hot_posts::router())
        .route(
            "/api/v1/schools/{school}/posts/{id}/interaction-state",
            get(interaction_state),
        )
        .route(
            "/api/v1/schools/{school}/posts/{id}/audience",
            axum::routing::patch(posts::set_audience),
        )
        .merge(post_management::router())
        .route("/api/v1/schools/{school}/post-reviews", get(reviews))
        .route("/api/v1/schools/{school}/posts/{id}/review", get(review))
        .route(
            "/api/v1/schools/{school}/post-summaries",
            get(post_summaries),
        )
        .route("/api/v1/schools/{school}/posts", get(posts).post(create))
        .route(
            "/api/v1/schools/{school}/posts/{id}",
            get(detail).put(update).delete(delete_post),
        )
        .route(
            "/api/v1/schools/{school}/posts/{id}/moderation-decisions",
            post(moderate),
        )
        .route(
            "/api/v1/schools/{school}/posts/{id}/comments",
            get(comments).post(comment),
        )
        .route(
            "/api/v1/schools/{school}/posts/{id}/comment-threads",
            get(comment_threads),
        )
        .route(
            "/api/v1/schools/{school}/comment-threads/{id}/replies",
            get(comment_replies),
        )
        .route(
            "/api/v1/schools/{school}/posts/{id}/comments/{target}/context",
            get(comment_context),
        )
        .route("/api/v1/schools/{school}/comments", get(all_comments))
        .route(
            "/api/v1/schools/{school}/comments/{id}/visibility",
            put(comment_visibility),
        )
        .route(
            "/api/v1/schools/{school}/comments/{id}",
            get(comments::comment_detail).delete(delete_comment),
        )
        .route(
            "/api/v1/schools/{school}/comments/{id}/moderation-decisions",
            post(moderate_comment),
        )
        .route(
            "/api/v1/schools/{school}/comments/{id}/reactions/like",
            put(comments::comment_like).delete(comments::comment_like),
        )
        .route(
            "/api/v1/schools/{school}/posts/{id}/reactions/{kind}",
            put(reaction).delete(reaction),
        )
        .route("/api/v1/schools/{school}/reactions", get(reactions))
        .route("/api/v1/schools/{school}/follows", get(follows))
        .route(
            "/api/v1/schools/{school}/follows/{id}",
            put(follow).delete(follow),
        )
        .route("/api/v1/schools/{school}/notifications", get(notices))
        .route(
            "/api/v1/schools/{school}/notification-summary",
            get(notification_summary),
        )
        .route(
            "/api/v1/schools/{school}/notifications/{id}/read",
            put(read),
        )
        .route("/api/v1/schools/{school}/cases", get(cases).post(case))
        .route(
            "/api/v1/schools/{school}/report-queue",
            get(cases::report_queue),
        )
        .route(
            "/api/v1/schools/{school}/report-queue/{id}",
            get(cases::report_workbench),
        )
        .route(
            "/api/v1/schools/{school}/cases/{id}/dispositions",
            post(cases::dispose_report),
        )
        .route(
            "/api/v1/schools/{school}/cases/{id}",
            get(cases::case_detail).put(resolve),
        )
        .route(
            "/api/v1/schools/{school}/comments/{id}/reports",
            post(cases::report_comment),
        )
        .layer(axum::middleware::map_response(
            |mut response: axum::response::Response| async move {
                response.headers_mut().insert(
                    axum::http::header::CACHE_CONTROL,
                    axum::http::HeaderValue::from_static("private, no-store"),
                );
                response
            },
        ))
}
mod hot_posts;

mod content_preferences;
pub mod emoji;

mod author_avatars;
