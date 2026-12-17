use crate::business::Actor;
use crate::business::Page;
use crate::business::Result;
use crate::community::domain::{CommentInput, CommentLikeState};
use serde_json::Value;
use uuid::Uuid;

pub trait CommentStore: Clone + Send + Sync + 'static {
    fn comment_detail(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn set_comment_like(
        &self,
        actor: &Actor,
        school: Uuid,
        comment: Uuid,
        liked: bool,
    ) -> impl std::future::Future<Output = Result<CommentLikeState>> + Send;
    fn comment_threads(
        &self,
        a: &Actor,
        s: Uuid,
        post: Uuid,
        page: Page,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn comment_replies(
        &self,
        a: &Actor,
        s: Uuid,
        root: Uuid,
        page: Page,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn comment_context(
        &self,
        a: &Actor,
        s: Uuid,
        post: Uuid,
        target: Uuid,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn comments(
        &self,
        a: &Actor,
        s: Uuid,
        id: Option<Uuid>,
        p: Page,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn comment(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: CommentInput,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn comment_visibility(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: crate::community::domain::SetCommentVisibility,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn delete_comment(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        revision: i64,
        reason: Option<String>,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
}
