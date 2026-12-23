use super::{captcha, passwords, telemetry::login_stage};
use crate::business::{Actor, Error, Result, SessionKind, require, text};
use crate::identity::south::port::{BrowserSessionStore, CredentialStore, PasswordEngine};
use serde::Deserialize;
use serde_json::Value;
#[derive(Deserialize)]
pub struct Login {
    pub username: String,
    pub password: String,
    pub captcha_id: Option<String>,
    pub captcha_code: Option<String>,
}

#[derive(Clone)]
pub struct Service<R, Passwords, Captchas>(R, passwords::Work<Passwords>, Captchas);
impl<
    R: BrowserSessionStore + CredentialStore,
    Passwords: PasswordEngine,
    Captchas: crate::identity::south::port::captcha::Generator + crate::identity::south::port::captcha::Store,
> Service<R, Passwords, Captchas>
{
    pub(crate) fn new(store: R, passwords: passwords::Work<Passwords>, captcha: Captchas) -> Self {
        Self(store, passwords, captcha)
    }
    pub async fn issue_captcha(&self, origin: &str, address: &str) -> Result<Value> {
        captcha::issue(&self.2, &self.2, origin, address).await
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
    pub async fn logout(&self, a: &Actor) -> Result<()> {
        if !a.is_admin_browser() {
            return Err(Error::Forbidden);
        }
        self.0.logout(&a.session_hash).await
    }
}
