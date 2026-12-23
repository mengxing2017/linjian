use crate::{
    business::Actor,
    miniapp_users::{
        domain::registration::{RegistrationSettings, RegistrationSettingsInput},
        south::{
            adapter::postgres::Repository,
            port::{ProfileStore, RegistrationSettingsStore},
        },
    },
};
use crate::{
    business::{Error, Result, require},
    miniapp_users::south::port::RegistrationStore,
};
use uuid::Uuid;
pub mod phone;

#[derive(Clone)]
pub struct Service(pub Repository);

impl Service {
    pub async fn list(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        query: &super::super::domain::Query,
    ) -> Result<Vec<super::super::domain::UserView>> {
        self.0.list(actor, school, query).await
    }

    pub async fn detail(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        account: Uuid,
    ) -> Result<super::super::domain::UserView> {
        self.0.detail(actor, school, account).await
    }

    pub async fn status(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        account: Uuid,
        input: super::super::domain::StatusInput,
    ) -> Result<()> {
        require(
            input.operation.is_some() || input.status != "banned",
            "请刷新后台并选择封禁时长",
        )?;
        self.0.status(actor, school, account, input).await
    }

    pub async fn own(&self, actor: &Actor) -> Result<super::super::domain::UserView> {
        require(!actor.is_admin_browser(), "请使用小程序身份")?;
        self.0.own(actor.id).await
    }

    pub async fn profile(
        &self,
        actor: &Actor,
        input: super::super::domain::ProfileInput,
    ) -> Result<super::super::domain::UserView> {
        self.0.profile(actor, input).await
    }

    pub async fn platform_mobile(
        &self,
        actor: &Actor,
        account: Uuid,
        input: super::super::domain::MobileInput,
    ) -> Result<()> {
        self.0.mobile(actor, account, input, true).await?;
        Ok(())
    }

    pub async fn school(
        &self,
        actor: &Actor,
        account: Uuid,
        input: super::super::domain::SchoolInput,
    ) -> Result<()> {
        self.0.school(actor, account, input).await
    }

    pub async fn upload(
        &self,
        actor: &Actor,
        bytes: Vec<u8>,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<Uuid> {
        self.0.upload(actor, bytes, files).await
    }

    pub async fn avatar(
        &self,
        actor: &Actor,
        asset: Uuid,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<(String, Vec<u8>)> {
        self.0.avatar(actor, asset, files).await
    }
}

#[derive(Clone)]
pub struct RegistrationSettingsService<Store: RegistrationSettingsStore = Repository>(pub Store);

impl<Store: RegistrationSettingsStore> RegistrationSettingsService<Store> {
    fn authorize(actor: &Actor) -> Result<()> {
        if !actor.is_admin_browser() {
            return Err(Error::Forbidden);
        }
        actor.platform()
    }

    pub async fn read(&self, actor: &Actor) -> Result<RegistrationSettings> {
        Self::authorize(actor)?;
        self.0.registration_settings().await
    }

    pub async fn update(
        &self,
        actor: &Actor,
        input: RegistrationSettingsInput,
    ) -> Result<RegistrationSettings> {
        Self::authorize(actor)?;
        input.validate()?;
        self.0.update_registration_settings(actor, input).await
    }
}
pub async fn register(store: &impl RegistrationStore, app: &str, openid: &str) -> Result<Uuid> {
    require(
        !app.trim().is_empty() && app.len() <= 128,
        "小程序 AppID 无效",
    )?;
    if openid.is_empty()
        || openid.len() > 256
        || openid.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(Error::Unavailable);
    }
    store.register(app, openid).await
}
