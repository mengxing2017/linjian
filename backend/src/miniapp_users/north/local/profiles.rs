use crate::{
    business::{Actor, Result, require},
    miniapp_users::{domain::*, south::port::ProfileStore},
};

#[derive(Clone)]
pub struct Service<R: ProfileStore>(R);
impl<R: ProfileStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn own(&self, actor: &Actor) -> Result<UserView> {
        require(!actor.is_admin_browser(), "请使用小程序身份")?;
        self.0.own(actor.id).await
    }
    pub async fn profile(&self, actor: &Actor, input: ProfileInput) -> Result<UserView> {
        self.0.profile(actor, input).await
    }
}
