use super::Repository;
use crate::source_access::{configuration::ConnectionConfig, domain::*};
use sqlx::Row;
use uuid::Uuid;

impl Repository {
    pub async fn material(&self, id: Uuid) -> Result<String> {
        let row = sqlx::query("SELECT origin,key_id FROM source_connections WHERE id=$1")
            .bind(id)
            .fetch_optional(&self.0)
            .await?
            .ok_or(Fault("not_found"))?;
        ConnectionConfig::from_env()?
            .ok_or(Fault("wekeeper_not_configured"))?
            .material(row.get("origin"), row.get("key_id"))
    }
}

impl crate::source_access::south::port::CredentialStore for Repository {
    async fn load_material(&self, id: Uuid) -> Result<String> {
        self.material(id).await
    }
}
