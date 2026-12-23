use super::passwords;
use crate::identity::south::port::{CredentialStore, ManagedAccountStore, PasswordEngine};
use crate::{
    business::{Actor, Error, Result, require, text},
    identity::domain,
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;
#[derive(Deserialize)]
pub struct ResetPassword {
    pub password: String,
}
#[derive(Deserialize)]
pub struct NewAccount {
    pub username: String,
    pub display_name: String,
    pub password: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AccountUpdate {
    pub display_name: String,
    pub active: bool,
}

#[derive(Clone)]
pub struct Service<R, Passwords>(R, passwords::Work<Passwords>);
impl<R: ManagedAccountStore + CredentialStore, Passwords: PasswordEngine> Service<R, Passwords> {
    pub(crate) fn new(store: R, passwords: passwords::Work<Passwords>) -> Self {
        Self(store, passwords)
    }
    pub async fn verify_current_password(&self, actor: &Actor, password: &str) -> Result<()> {
        actor.platform()?;
        require(password.len() <= 128, "密码过长")?;
        self.0.throttle(&actor.username).await?;
        let (id, hash) = self
            .0
            .account(&actor.username)
            .await?
            .ok_or(Error::Unauthorized)?;
        let valid = self.1.verify(password, &hash).await?;
        if id != actor.id || !valid {
            self.0.failed(&actor.username).await?;
            return Err(Error::Unauthorized);
        }
        Ok(())
    }
    pub async fn create(&self, actor: &Actor, input: NewAccount) -> Result<Value> {
        let created = self.create_managed(actor, input, false).await?;
        Ok(json!({"id": created["id"]}))
    }
    pub async fn create_platform_admin(&self, actor: &Actor, input: NewAccount) -> Result<Value> {
        self.create_managed(actor, input, true).await
    }
    async fn create_managed(
        &self,
        actor: &Actor,
        input: NewAccount,
        platform_admin: bool,
    ) -> Result<Value> {
        actor.platform()?;
        let username = text(&input.username, 1, 100)?;
        let display_name = text(&input.display_name, 1, 100)?;
        domain::password::validate(&input.password)?;
        let hash = self.1.hash(&input.password).await?;
        self.0
            .create_managed(actor, &username, &display_name, &hash, platform_admin)
            .await
    }
    pub async fn delete_platform_admin(&self, actor: &Actor, target: Uuid) -> Result<()> {
        actor.platform()?;
        self.0.delete_platform_admin(actor, target).await
    }
    pub async fn set_platform_admin_active(
        &self,
        actor: &Actor,
        target: Uuid,
        active: bool,
    ) -> Result<()> {
        actor.platform()?;
        if actor.id == target {
            return Err(Error::CannotChangeOwnAccountStatus);
        }
        self.0
            .set_platform_admin_active(actor, target, active)
            .await
    }
    pub async fn bootstrap(
        &self,
        username: &str,
        name: &str,
        password: &str,
        admin: bool,
    ) -> Result<Uuid> {
        domain::password::validate(password)?;
        let hash = self.1.hash(password).await?;
        self.0
            .create(&text(username, 1, 100)?, &text(name, 1, 100)?, &hash, admin)
            .await
    }
    pub async fn list(&self, a: &Actor) -> Result<Vec<Value>> {
        a.platform()?;
        self.0.list(a.id).await
    }
    pub async fn update(&self, a: &Actor, id: Uuid, input: AccountUpdate) -> Result<()> {
        a.platform()?;
        require(a.id != id, "不能通过管理接口禁用自身")?;
        self.0
            .update(a, id, &text(&input.display_name, 1, 100)?, input.active)
            .await
    }
    pub async fn reset(&self, a: &Actor, id: Uuid, p: &str) -> Result<()> {
        a.platform()?;
        domain::password::validate(p)?;
        self.0.reset_password(a, id, &self.1.hash(p).await?).await
    }
    pub async fn profile(&self, a: &Actor, name: &str) -> Result<Value> {
        require(a.is_admin_browser(), "小程序请使用独立用户资料接口")?;
        self.0.profile(a.id, &text(name, 1, 100)?).await
    }
}
