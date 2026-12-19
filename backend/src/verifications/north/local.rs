use crate::business::{Actor, Result};
use crate::verifications::{
    domain::{Decision, DecisionScope, own_school},
    south::{adapter::postgres::Repository, port::Store},
};
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R = Repository>(pub R);

impl Service {
    pub fn owner(actor: &Actor) -> Result<(Uuid, Uuid)> {
        Ok((actor.id, own_school(actor)?))
    }
}

impl<R: Store> Service<R> {
    pub async fn school_decision(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        decision: Decision,
    ) -> Result<serde_json::Value> {
        self.0
            .decide(actor, id, decision, DecisionScope::School(school))
            .await
    }

    pub fn store(&self) -> &impl Store {
        &self.0
    }

    pub async fn cleanup(&self) -> Result<()> {
        self.0.cleanup().await
    }
}
