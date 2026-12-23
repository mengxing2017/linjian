use crate::business::{Actor, Result};
use crate::schools::domain::profile::{SchoolQuery, SchoolView};
use serde_json::Value;
use std::future::Future;
use uuid::Uuid;
pub trait ProfileStore: Clone + Send + Sync + 'static {
    fn require_active(&self, school: Uuid) -> impl std::future::Future<Output = Result<()>> + Send;
    fn list(&self, a: &Actor) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    type Files: Send + Sync;
    fn search_schools(
        &self,
        actor: &Actor,
        query: &SchoolQuery,
        platform: bool,
    ) -> impl Future<Output = Result<Vec<Value>>> + Send;
    fn school_detail(
        &self,
        actor: &Actor,
        school: Uuid,
    ) -> impl Future<Output = Result<SchoolView>> + Send;
    fn branding(
        &self,
        school: Uuid,
        slot: &str,
        files: Self::Files,
    ) -> impl Future<Output = Result<(String, Vec<u8>)>> + Send;
    fn save_school(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        input: Value,
    ) -> impl Future<Output = Result<SchoolView>> + Send;
}

pub trait MemberBindingStore: Clone + Send + Sync {
    fn bind(&self, a: &Actor, school: Uuid)
    -> impl std::future::Future<Output = Result<()>> + Send;
}

pub mod artwork;

pub mod blocked_words;
pub mod home_menu;
pub mod permissions;
pub mod school_recommendations;
