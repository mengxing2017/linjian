use super::telemetry::record_session_result;
use crate::business::{Result, text};
use crate::identity::south::port::{MiniappIdentityProvider, MiniappSessionStore};
use serde_json::Value;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: MiniappSessionStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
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
}
