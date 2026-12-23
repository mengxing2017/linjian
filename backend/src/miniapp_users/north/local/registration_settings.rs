use crate::{
    business::{Actor, Error, Result},
    miniapp_users::{
        domain::registration::{RegistrationSettings, RegistrationSettingsInput},
        south::port::RegistrationSettingsStore,
    },
};
#[derive(Clone)]
pub struct RegistrationSettingsService<Store: RegistrationSettingsStore>(Store);

impl<Store: RegistrationSettingsStore> RegistrationSettingsService<Store> {
    pub fn new(store: Store) -> Self {
        Self(store)
    }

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
