use crate::business::Result;
use serde_json::Value;
use uuid::Uuid;

pub trait AuditQueryStore: Clone + Send + Sync + 'static {
    fn list(
        &self,
        school: Uuid,
        limit: i64,
        offset: i64,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
}
