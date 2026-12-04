use crate::{
    business::{Actor, Result},
    community::domain::content_preference::ContentTarget,
};
use uuid::Uuid;
pub trait AuthorAvatarStore: Clone + Send + Sync + 'static {
    fn author_avatar(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<(String, Vec<u8>)>> + Send;
}
