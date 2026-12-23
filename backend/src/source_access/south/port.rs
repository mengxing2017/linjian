//! Server-only deployment credential boundary; plaintext never becomes a read DTO.
use crate::source_access::domain::Result;
use uuid::Uuid;
pub trait CredentialStore {
    fn load_material(&self, id: Uuid) -> impl std::future::Future<Output = Result<String>> + Send;
}

use crate::{
    business::Actor,
    source_access::{
        configuration::ConnectionConfig,
        domain::school_binding::{BindingInput, SchoolRouteSettings},
    },
};
use serde_json::Value;
use std::future::Future;

pub trait ConnectionStore {
    fn configured_connection(
        &self,
        config: &ConnectionConfig,
    ) -> impl Future<Output = Result<Option<Value>>> + Send;
    fn save(
        &self,
        actor: &Actor,
        config: ConnectionConfig,
        source: Uuid,
        capability: Value,
    ) -> impl Future<Output = Result<Value>> + Send;
}

pub trait SchoolBindingStore: CredentialStore {
    fn bindings(
        &self,
        actor: &Actor,
        school: Uuid,
    ) -> impl Future<Output = Result<SchoolRouteSettings>> + Send;
    fn school_connection(&self, school: Uuid) -> impl Future<Output = Result<Option<Uuid>>> + Send;
    fn configured_connection(
        &self,
        config: &ConnectionConfig,
    ) -> impl Future<Output = Result<Option<Value>>> + Send;
    fn connection(&self, id: Uuid) -> impl Future<Output = Result<Value>> + Send;
    fn bind(
        &self,
        actor: &Actor,
        school: Uuid,
        connection: Uuid,
        input: BindingInput,
        expected: i64,
        connection_revision: i64,
    ) -> impl Future<Output = Result<Value>> + Send;
}

pub trait SourceVerifier {
    fn check(
        &self,
        origin: &str,
        key: &str,
        secret_text: &str,
        path: &str,
        route: Option<&str>,
    ) -> impl Future<Output = Result<Value>> + Send;
}
