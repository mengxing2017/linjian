use super::super::domain;
use crate::business::{Actor, Error, Result, SessionKind, require, text};
use crate::identity::south::port::{MiniappIdentityProvider, PasswordEngine, Store};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;
async fn login_stage<T>(
    stage: &'static str,
    work: impl std::future::Future<Output = Result<T>>,
) -> Result<T> {
    use tracing::Instrument;
    async move {
        let started = std::time::Instant::now();
        let result = work.await;
        record_session_result(stage, started, &result);
        result
    }
    .instrument(tracing::info_span!("admin_login", stage))
    .await
}
fn record_session_result<T>(stage: &'static str, started: std::time::Instant, result: &Result<T>) {
    let outcome = match result {
        Ok(_) => "success",
        Err(Error::SessionRevoked) => "revoked",
        Err(Error::RefreshReused) => "reused",
        Err(Error::RefreshExpired) => "expired",
        Err(Error::MiniappBanned | Error::MiniappBannedUntil(_)) => "banned",
        Err(Error::SchoolUnavailable | Error::Forbidden) => "scope_unavailable",
        Err(Error::Unauthorized) => "invalid",
        Err(Error::Database(_)) => "database_failed",
        Err(Error::Unavailable) => "unavailable",
        Err(Error::CaptchaRateLimited(_) | Error::RateLimited) => "rate_limited",
        Err(_) => "failed",
    };
    tracing::info!(
        stage,
        outcome,
        elapsed_ms = started.elapsed().as_millis() as u64
    );
}
#[derive(Clone)]
pub struct Service<R, Passwords, Captchas>(pub R, passwords::Work<Passwords>, Captchas);
#[derive(Deserialize)]
pub struct Login {
    pub username: String,
    pub password: String,
    pub captcha_id: Option<String>,
    pub captcha_code: Option<String>,
}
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
impl<
    R: Store,
    Passwords: PasswordEngine,
    Captchas: crate::identity::south::port::captcha::Generator + crate::identity::south::port::captcha::Store,
> Service<R, Passwords, Captchas>
{
    pub async fn issue_captcha(&self, origin: &str, address: &str) -> Result<Value> {
        captcha::issue(&self.2, &self.2, origin, address).await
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
    pub fn new(store: R, passwords: Passwords, captcha: Captchas) -> Self {
        Self(store, passwords::Work::new(passwords), captcha)
    }
    pub async fn reauthenticate_miniapp_with_code(
        &self,
        input: crate::identity::domain::miniapp::Reauthenticate,
        provider: &impl MiniappIdentityProvider,
    ) -> Result<Value> {
        crate::identity::domain::miniapp::validate_secret(&input.refresh_token)?;
        let (app, openid) = provider.exchange(&text(&input.code, 1, 256)?).await?;
        self.reauthenticate_miniapp(input, &app, &openid).await
    }
    pub async fn reauthenticate_miniapp(
        &self,
        input: crate::identity::domain::miniapp::Reauthenticate,
        app: &str,
        openid: &str,
    ) -> Result<Value> {
        crate::identity::domain::miniapp::validate_secret(&input.refresh_token)?;
        let started = std::time::Instant::now();
        let result = self.0.reauthenticate_miniapp(&input, app, openid).await;
        record_session_result("miniapp_session_reauthenticate", started, &result);
        result
    }
    pub async fn refresh_miniapp(
        &self,
        input: crate::identity::domain::miniapp::Refresh,
    ) -> Result<Value> {
        crate::identity::domain::miniapp::validate_secret(&input.refresh_token)?;
        let started = std::time::Instant::now();
        let result = self.0.refresh_miniapp(&input).await;
        record_session_result("miniapp_session_refresh", started, &result);
        result
    }
    pub async fn logout_miniapp(
        &self,
        input: crate::identity::domain::miniapp::Logout,
    ) -> Result<()> {
        crate::identity::domain::miniapp::validate_secret(&input.refresh_token)?;
        self.0.logout_miniapp(&input.refresh_token).await
    }
    pub async fn login(
        &self,
        input: Login,
        origin: &str,
        address: &str,
    ) -> Result<(String, Actor)> {
        let name = text(&input.username, 1, 100)?;
        require(input.password.len() <= 128, "密码过长")?;
        self.2.captcha_limit("login", address, 30).await?;
        login_stage("throttle", self.0.throttle(&name)).await?;
        captcha::verify(
            &self.2,
            input.captcha_id.as_deref(),
            input.captcha_code.as_deref(),
            origin,
        )
        .await?;
        let Some(account) = login_stage("account_lookup", self.0.login_account(&name)).await?
        else {
            self.0.failed(&name).await?;
            return Err(Error::LoginUserNotFound);
        };
        let (id, hash) = match account.credentials() {
            Ok(credentials) => credentials,
            Err(error) => {
                self.0.failed(&name).await?;
                return Err(error);
            }
        };
        let valid = login_stage("password_verify", self.1.verify(&input.password, &hash)).await?;
        if !valid {
            self.0.failed(&name).await?;
            return Err(Error::InvalidCredentials);
        }
        login_stage(
            "session_create",
            self.0.session(id, SessionKind::AdminBrowser, Some(origin)),
        )
        .await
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
}

impl<R: Store, Passwords: PasswordEngine, Captchas> Service<R, Passwords, Captchas> {
    pub async fn authenticate(&self, token: &str, kind: SessionKind) -> Result<Actor> {
        self.0.authenticate(token, kind).await
    }
    pub async fn logout(&self, a: &Actor) -> Result<()> {
        if !a.is_admin_browser() {
            return Err(Error::Forbidden);
        }
        self.0.logout(&a.session_hash).await
    }
    pub async fn profile(&self, a: &Actor, name: &str) -> Result<Value> {
        require(a.is_admin_browser(), "小程序请使用独立用户资料接口")?;
        self.0.profile(a.id, &text(name, 1, 100)?).await
    }
}
pub mod captcha;
pub mod lifecycle;
mod passwords;
