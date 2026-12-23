use crate::{
    business::{Actor, Result, text},
    verifications::{domain::own_school, south::port::QualificationStore},
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: QualificationStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn cancel_merchant(&self, actor: &Actor, id: Uuid) -> Result<()> {
        self.0
            .remove(actor, id, Some(own_school(actor)?), None)
            .await
    }
    pub async fn platform_revoke(&self, actor: &Actor, id: Uuid, reason: &str) -> Result<()> {
        actor.platform()?;
        self.0
            .remove(actor, id, None, Some(&text(reason, 1, 500)?))
            .await
    }
    pub(super) async fn own_list(&self, actor: &Actor, school: Uuid) -> Result<Vec<Value>> {
        self.0.qualifications(actor, school).await
    }
}
