use crate::{
    business::{Actor, Result},
    community::{
        domain::content_preference::ContentTarget,
        south::port::{AuthorAvatarStore, UserAvatarStore},
    },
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

#[derive(Clone)]
pub struct Service<R>(R);

impl<R: UserAvatarStore> Service<R> {
    pub async fn user_avatar(
        &self,
        actor: &Actor,
        school: Uuid,
        user: Uuid,
        version: &str,
    ) -> Result<(String, Vec<u8>)> {
        actor.authorize(school, "member")?;
        self.0.user_avatar(actor, school, user, version).await
    }
}

impl<R> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
}
