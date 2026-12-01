use crate::business::{Actor, Result};
use serde_json::Value;
use uuid::Uuid;
pub trait Store: Clone + Send + Sync + 'static {
    fn require_active(&self, school: Uuid) -> impl std::future::Future<Output = Result<()>> + Send;
    fn list(&self, a: &Actor) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn bind(&self, a: &Actor, school: Uuid)
    -> impl std::future::Future<Output = Result<()>> + Send;
    fn resources(
        &self,
        school: Uuid,
        operator: bool,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn click(&self, school: Uuid, id: Uuid)
    -> impl std::future::Future<Output = Result<()>> + Send;
}

pub mod resources;

pub mod blocked_words;
pub mod home_menu;
pub mod permissions;
pub mod school_recommendations;
