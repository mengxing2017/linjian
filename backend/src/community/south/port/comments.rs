use crate::business::Actor;
use crate::business::Page;
use crate::business::Result;
use crate::community::domain::CommentInput;
use serde_json::Value;
use uuid::Uuid;

pub trait CommentStore: Clone + Send + Sync + 'static {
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
    ) -> impl std::future::Future<Output = Result<()>> + Send;
}
