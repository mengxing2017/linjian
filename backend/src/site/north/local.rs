use super::super::south::adapter::postgres::Repository;
use crate::business::{Actor, Result};
use crate::site::domain::{AdminSiteSettings, PublicSiteSettings, SiteSettingsInput};
use crate::site::south::port::Store;

#[derive(Clone)]
pub struct Service<R: Store = Repository>(pub R);

impl<R: Store> Service<R> {
    pub async fn prepare_logo(
        &self,
        actor: &Actor,
        asset: uuid::Uuid,
    ) -> Result<serde_json::Value> {
        actor.platform()?;
        self.0.prepare_logo(actor, asset).await
    }

    pub async fn logo_variant(&self, hash: &str, variant: &str) -> Result<(String, Vec<u8>)> {
        self.0.logo_variant(hash, variant).await
    }
    pub async fn public(&self) -> Result<PublicSiteSettings> {
        self.0.public().await
    }

    pub async fn public_with_etag(&self) -> Result<(PublicSiteSettings, String)> {
        let settings = self.public().await?;
        let bytes =
            serde_json::to_vec(&settings).map_err(|_| crate::business::Error::Unavailable)?;
        let digest = crate::media::south::adapter::filesystem::digest(&bytes);
        Ok((settings, format!("\"{digest}\"")))
    }

    pub async fn miniapp_login_background(&self) -> Result<(String, Vec<u8>)> {
        self.0.miniapp_login_background().await
    }

    pub async fn logo(&self) -> Result<(String, Vec<u8>)> {
        self.0.logo().await
    }

    pub async fn admin(&self, a: &Actor) -> Result<AdminSiteSettings> {
        a.platform()?;
        self.0.admin(a).await
    }

    pub async fn update(&self, a: &Actor, input: SiteSettingsInput) -> Result<AdminSiteSettings> {
        a.platform()?;
        crate::business::require(input.revision >= 0, "站点配置版本无效")?;
        self.0.update(a, input).await
    }
}
