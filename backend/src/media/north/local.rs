use crate::{
    business::{Actor, Result},
    media::south::adapter::postgres::Repository,
};
use serde_json::Value;
use uuid::Uuid;
#[derive(Clone)]
pub struct Service(pub Repository);
impl Service {
    pub fn default_avatar(&self, key: &str) -> Result<&'static [u8]> {
        crate::media::default_avatars::bytes(key)
    }

    pub fn default_avatars(&self) -> Result<Vec<crate::media::default_avatars::DefaultAvatar>> {
        crate::media::default_avatars::catalog()
    }

    pub async fn lease(
        &self,
        actor: &Actor,
        school: Uuid,
        draft: Uuid,
        assets: Vec<Uuid>,
    ) -> Result<Value> {
        self.0.lease(actor, school, draft, assets).await
    }

    pub async fn put(
        &self,
        a: &Actor,
        s: Uuid,
        purpose: &str,
        b: Vec<u8>,
        key: Uuid,
    ) -> Result<Value> {
        self.0.upload(a, Some(s), purpose, b, key).await
    }
    pub async fn get(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<(String, Vec<u8>)> {
        self.0.get(a, s, id).await
    }
    pub async fn review_image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> Result<(String, Vec<u8>)> {
        self.0.review_image(actor, school, id).await
    }
    pub async fn feed_thumbnail(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> Result<(String, Vec<u8>)> {
        self.0.feed_thumbnail(actor, school, id).await
    }
}
