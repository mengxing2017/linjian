use super::Service;
use crate::{
    business::{Actor, Result},
    community::{domain::content_preference::ContentTarget, south::port::AuthorAvatarStore},
};
use uuid::Uuid;
impl<R: AuthorAvatarStore> Service<R> {
    pub async fn author_avatar(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        id: Uuid,
    ) -> Result<(String, Vec<u8>)> {
        actor.authorize(school, "member")?;
        self.0.author_avatar(actor, school, target, id).await
    }
}
