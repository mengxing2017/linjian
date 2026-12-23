use crate::{
    business::Actor,
    source_access::{
        configuration::ConnectionConfig,
        domain::{
            school_binding::{BindingInput, SchoolRouteSettings},
            *,
        },
        south::port::{SchoolBindingStore, SourceVerifier},
    },
};
use serde_json::Value;
use uuid::Uuid;
#[derive(Clone)]
pub struct Service<R, V> {
    store: R,
    verifier: V,
    config: fn() -> Result<Option<ConnectionConfig>>,
}

impl<R: SchoolBindingStore, V: SourceVerifier> Service<R, V> {
    pub fn new(store: R, verifier: V, config: fn() -> Result<Option<ConnectionConfig>>) -> Self {
        Self {
            store,
            verifier,
            config,
        }
    }
    pub async fn bindings(&self, actor: &Actor, school: Uuid) -> Result<SchoolRouteSettings> {
        self.store.bindings(actor, school).await
    }
    pub async fn bind(
        &self,
        a: &Actor,
        school: Uuid,
        v: BindingInput,
        expected: i64,
    ) -> Result<Value> {
        ensure(a.platform_admin, "forbidden")?;
        ensure(identifier(&v.route_id), "invalid_request")?;
        let repo = &self.store;
        // Disabling an existing school route must also work without upstream availability/configuration.
        let existing = if !v.active {
            repo.school_connection(school).await?
        } else {
            None
        };
        let connection_id = if let Some(id) = existing {
            id
        } else {
            let config = (self.config)()?.ok_or(Fault("wekeeper_not_configured"))?;
            let current = repo
                .configured_connection(&config)
                .await?
                .ok_or(Fault("wekeeper_connection_unverified"))?;
            current["id"]
                .as_str()
                .and_then(|id| id.parse().ok())
                .ok_or(Fault("protocol_error"))?
        };
        let conn = repo.connection(connection_id).await?;
        if v.active {
            let raw = self.store.load_material(connection_id).await?;
            let cap = self
                .verifier
                .check(
                    conn["origin"].as_str().ok_or(Fault("invalid_request"))?,
                    conn["key_id"].as_str().ok_or(Fault("invalid_request"))?,
                    &raw,
                    "/api/v2/source-route-checks",
                    Some(&v.route_id),
                )
                .await?;
            ensure(
                cap["routes"].as_array().is_some_and(|rs| {
                    rs.iter()
                        .any(|r| r["route_id"] == v.route_id && r["available"] == true)
                }),
                "route_unavailable",
            )?;
        }
        repo.bind(
            a,
            school,
            connection_id,
            v,
            expected,
            conn["revision"].as_i64().ok_or(Fault("protocol_error"))?,
        )
        .await
    }
}
