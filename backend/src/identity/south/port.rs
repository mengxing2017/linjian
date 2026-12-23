use crate::business::{Actor, Result, SessionKind};
use serde_json::Value;
use uuid::Uuid;
pub trait PasswordEngine: Clone + Send + Sync + 'static {
    fn hash(&self, password: &str) -> Result<String>;
    fn verify(&self, password: &str, hash: &str) -> Result<bool>;
}

pub trait MiniappSessionStore: Clone + Send + Sync + 'static {
    fn reauthenticate_miniapp(
        &self,
        input: &crate::identity::domain::miniapp::Reauthenticate,
        app: &str,
        openid: &str,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn refresh_miniapp(
        &self,
        input: &crate::identity::domain::miniapp::Refresh,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn logout_miniapp(&self, refresh: &str)
    -> impl std::future::Future<Output = Result<()>> + Send;
}

pub trait CredentialStore: Clone + Send + Sync + 'static {
    fn account(
        &self,
        username: &str,
    ) -> impl std::future::Future<Output = Result<Option<(Uuid, String)>>> + Send;
    fn login_account(
        &self,
        username: &str,
    ) -> impl std::future::Future<Output = Result<Option<crate::identity::domain::LoginAccount>>> + Send;
    fn throttle(&self, username: &str) -> impl std::future::Future<Output = Result<()>> + Send;
    fn failed(&self, username: &str) -> impl std::future::Future<Output = Result<()>> + Send;
}

pub trait BrowserSessionStore: Clone + Send + Sync + 'static {
    fn session(
        &self,
        id: Uuid,
        kind: SessionKind,
        origin: Option<&str>,
    ) -> impl std::future::Future<Output = Result<(String, Actor)>> + Send;
    fn logout(&self, h: &str) -> impl std::future::Future<Output = Result<()>> + Send;
}

pub trait AuthenticationStore: Clone + Send + Sync + 'static {
    fn authenticate(
        &self,
        token: &str,
        kind: SessionKind,
    ) -> impl std::future::Future<Output = Result<Actor>> + Send;
}

pub trait ManagedAccountStore: Clone + Send + Sync + 'static {
    fn create(
        &self,
        username: &str,
        name: &str,
        password: &str,
        admin: bool,
    ) -> impl std::future::Future<Output = Result<Uuid>> + Send;
    fn create_managed(
        &self,
        actor: &Actor,
        username: &str,
        name: &str,
        password: &str,
        platform_admin: bool,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn delete_platform_admin(
        &self,
        actor: &Actor,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
    fn set_platform_admin_active(
        &self,
        actor: &Actor,
        target: Uuid,
        active: bool,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
    fn list(&self, actor: Uuid) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn update(
        &self,
        actor: &Actor,
        id: Uuid,
        name: &str,
        active: bool,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
    fn reset_password(
        &self,
        actor: &Actor,
        id: Uuid,
        password: &str,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
    fn profile(
        &self,
        id: Uuid,
        name: &str,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
}
pub mod captcha;
pub mod lifecycle;
pub trait MiniappIdentityProvider: Sync {
    fn exchange(
        &self,
        code: &str,
    ) -> impl std::future::Future<Output = crate::business::Result<(String, String)>> + Send;
}
