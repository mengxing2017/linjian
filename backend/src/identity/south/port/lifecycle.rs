use crate::{
    business::{Actor, Result},
    identity::domain::cancellation::{BlockInput, CancelInput, GovernanceQuery, RevokeInput},
};
use serde_json::Value;
use uuid::Uuid;

pub trait LifecycleStore: Clone + Send + Sync {
    fn cleanup_requests(
        &self,
        actor: &Actor,
        query: &GovernanceQuery,
    ) -> impl Future<Output = Result<Vec<Value>>> + Send;
    fn challenge(
        &self,
        actor: &Actor,
        app: &str,
        openid: &str,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn cancel(
        &self,
        actor: &Actor,
        input: &CancelInput,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn receipt(&self, challenge: &str) -> impl Future<Output = Result<Value>> + Send;
    fn blocks(
        &self,
        actor: &Actor,
        query: &GovernanceQuery,
    ) -> impl Future<Output = Result<Vec<Value>>> + Send;
    fn create_block(
        &self,
        actor: &Actor,
        input: &BlockInput,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn revoke_block(
        &self,
        actor: &Actor,
        id: Uuid,
        input: &RevokeInput,
    ) -> impl Future<Output = Result<()>> + Send;
}
