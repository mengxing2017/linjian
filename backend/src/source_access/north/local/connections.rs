use crate::{
    business::Actor,
    source_access::{
        configuration::ConnectionConfig,
        domain::*,
        south::port::{ConnectionStore, SourceVerifier},
    },
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConnectionInput {}
#[derive(Serialize)]
pub struct ConnectionSettings {
    pub configured: bool,
    pub origin: Option<String>,
    pub key_id: Option<String>,
    pub connection: Option<Value>,
}

#[derive(Clone)]
pub struct Service<R, V> {
    store: R,
    verifier: V,
    config: fn() -> Result<Option<ConnectionConfig>>,
}

impl<R: ConnectionStore, V: SourceVerifier> Service<R, V> {
    pub fn new(store: R, verifier: V, config: fn() -> Result<Option<ConnectionConfig>>) -> Self {
        Self {
            store,
            verifier,
            config,
        }
    }
    pub async fn list(&self, a: &Actor) -> Result<ConnectionSettings> {
        ensure(a.platform_admin, "forbidden")?;
        let config = (self.config)()?;
        let connection = if let Some(config) = &config {
            self.store.configured_connection(config).await?
        } else {
            None
        };
        Ok(ConnectionSettings {
            configured: config.is_some(),
            origin: config.as_ref().map(|c| c.origin.clone()),
            key_id: config.as_ref().map(|c| c.key_id.clone()),
            connection,
        })
    }
    pub async fn save(&self, a: &Actor, _: ConnectionInput) -> Result<Value> {
        ensure(a.platform_admin, "forbidden")?;
        let config = (self.config)()?.ok_or(Fault("wekeeper_not_configured"))?;
        let capability = self
            .verifier
            .check(
                &config.origin,
                &config.key_id,
                &config.material(&config.origin, &config.key_id)?,
                "/api/v2/source-authentications",
                None,
            )
            .await?;
        ensure(
            capability["schema_versions"]
                .as_array()
                .is_some_and(|v| v.contains(&json!(2)))
                && capability["signature_versions"]
                    .as_array()
                    .is_some_and(|v| v.contains(&json!(2)))
                && capability["paths"]["events"] == "/api/v2/source-events",
            "unsupported_version",
        )?;
        let source = authenticated_caller(&capability)?;
        self.store.save(a, config, source, capability).await
    }
}
pub fn authenticated_caller(capability: &Value) -> Result<Uuid> {
    capability["source_id"]
        .as_str()
        .and_then(|v| v.parse().ok())
        .ok_or(Fault("protocol_error"))
}
