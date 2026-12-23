use super::super::south::adapter::postgres::Repository;
use crate::business::{Actor, Result};
use crate::schools::south::port::Store;
use serde_json::Value;
use uuid::Uuid;
pub mod permissions;
pub mod school_recommendations;
#[derive(Clone)]
pub struct Service<R: Store = Repository>(pub R);
impl<R: Store> Service<R> {
    pub async fn require_active(&self, school: Uuid) -> Result<()> {
        self.0.require_active(school).await
    }
}

impl<R: Store> Service<R> {
    pub async fn list(&self, a: &Actor) -> Result<Vec<Value>> {
        self.0.list(a).await
    }
    pub async fn bind(&self, a: &Actor, s: Uuid) -> Result<()> {
        self.0.bind(a, s).await
    }
}

impl Service<Repository> {
    pub async fn search(
        &self,
        actor: &Actor,
        query: &super::super::domain::profile::SchoolQuery,
        platform: bool,
    ) -> Result<Vec<Value>> {
        self.0.search_schools(actor, query, platform).await
    }

    pub async fn detail(&self, actor: &Actor, school: Uuid) -> Result<Value> {
        let school_view = self.0.school_detail(actor, school).await?;
        if actor.is_admin_browser() && actor.has_permission(school, "school.profile.read") {
            serde_json::to_value(school_view).map_err(|_| crate::business::Error::Unavailable)
        } else {
            Ok(school_view.directory())
        }
    }

    pub async fn branding(
        &self,
        school: Uuid,
        slot: &str,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<(String, Vec<u8>)> {
        self.0.branding(school, slot, files).await
    }

    pub async fn create_profile(
        &self,
        actor: &Actor,
        input: Value,
    ) -> Result<super::super::domain::profile::SchoolView> {
        self.0.save_school(actor, None, input).await
    }

    pub async fn create(
        &self,
        a: &Actor,
        name: &str,
        latitude: f64,
        longitude: f64,
        region: [&str; 3],
    ) -> Result<Value> {
        serde_json::to_value(
            self.0
                .save_school(
                    a,
                    None,
                    serde_json::json!({"name":name,"latitude":latitude,"longitude":longitude,"province":region[0],"city":region[1],"area":region[2]}),
                )
                .await?,
        )
        .map_err(|_| crate::business::Error::Unavailable)
    }
    pub async fn update(&self, a: &Actor, id: Uuid, v: Value) -> Result<Value> {
        serde_json::to_value(self.0.save_school(a, Some(id), v).await?)
            .map_err(|_| crate::business::Error::Unavailable)
    }
}
