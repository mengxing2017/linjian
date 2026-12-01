use crate::business::Actor;
use crate::business::Result;
use crate::community::domain::PostInput;
use serde_json::Value;
use uuid::Uuid;

pub trait PostCommands: Clone + Send + Sync + 'static {
    fn create(
        &self,
        a: &Actor,
        s: Uuid,
        v: PostInput,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn update(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: PostInput,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn delete_post(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
        revision: i64,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
}
