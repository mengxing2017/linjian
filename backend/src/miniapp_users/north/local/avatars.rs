use crate::{
    business::{Actor, Result},
    miniapp_users::south::port::AvatarStore,
};
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R: AvatarStore>(R, R::Files);
impl<R: AvatarStore> Service<R> {
    pub fn new(store: R, files: R::Files) -> Self {
        Self(store, files)
    }
    pub async fn upload(&self, actor: &Actor, bytes: Vec<u8>) -> Result<Uuid> {
        self.0.upload(actor, bytes, self.1.clone()).await
    }
    pub async fn avatar(&self, actor: &Actor, asset: Uuid) -> Result<(String, Vec<u8>)> {
        self.0.avatar(actor, asset, self.1.clone()).await
    }
}
