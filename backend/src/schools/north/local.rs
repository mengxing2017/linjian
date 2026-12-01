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
    pub async fn resources(&self, a: &Actor, school: Uuid) -> Result<Vec<Value>> {
        a.authorize(school, "member")?;
        self.0
            .resources(school, a.has_permission(school, "resource.school.read"))
            .await
    }
    pub async fn published_resources(&self, a: &Actor, school: Uuid) -> Result<Vec<Value>> {
        a.authorize(school, "member")?;
        self.0.resources(school, false).await
    }
}

impl<R: Store> Service<R> {
    pub async fn list(&self, a: &Actor) -> Result<Vec<Value>> {
        self.0.list(a).await
    }
    pub async fn bind(&self, a: &Actor, s: Uuid) -> Result<()> {
        self.0.bind(a, s).await
    }

    pub async fn click(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<()> {
        a.authorize(s, "member")?;
        self.0.click(s, id).await
    }
}

impl<R: Store> Service<R> {
    pub async fn global_resources(&self, a: &Actor) -> Result<Vec<Value>> {
        a.platform()?;
        self.0.resources(Uuid::nil(), true).await
    }
}

impl Service<Repository> {
    pub async fn create(
        &self,
        a: &Actor,
        name: &str,
        latitude: f64,
        longitude: f64,
    ) -> Result<Value> {
        serde_json::to_value(
            self.0
                .save_school(
                    a,
                    None,
                    serde_json::json!({"name":name,"latitude":latitude,"longitude":longitude}),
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
