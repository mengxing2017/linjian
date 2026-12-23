use crate::{
    business::{Actor, Page, Result},
    verifications::{
        domain::{Decision, DecisionScope, Submission, own_school},
        south::port::ApplicationStore,
    },
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: ApplicationStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub fn policy(&self, actor: &Actor) -> Result<Value> {
        own_school(actor)?;
        Ok(self.0.policy())
    }
    pub async fn upload(&self, actor: &Actor, purpose: &str, bytes: Vec<u8>) -> Result<Value> {
        self.0
            .upload(actor, own_school(actor)?, purpose, bytes)
            .await
    }
    pub async fn own_detail(&self, actor: &Actor, id: Uuid) -> Result<Value> {
        self.0
            .detail(id, Some((actor.id, own_school(actor)?)))
            .await
    }
    pub async fn own_preview(&self, actor: &Actor, id: Uuid) -> Result<Vec<u8>> {
        self.0
            .preview(id, Some((actor.id, own_school(actor)?)))
            .await
    }
    pub async fn submit(&self, actor: &Actor, input: Submission) -> Result<Value> {
        self.0.submit(actor, own_school(actor)?, input).await
    }
    pub async fn withdraw(&self, actor: &Actor, id: Uuid, revision: i64) -> Result<Value> {
        let decision = Decision {
            revision,
            decision: String::new(),
            reason: None,
        };
        self.0
            .decide(actor, id, decision, DecisionScope::Owner)
            .await
    }
    pub async fn platform_list(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        page: &Page,
    ) -> Result<Vec<Value>> {
        actor.platform()?;
        self.0.list(None, school, page).await
    }
    pub async fn platform_detail(&self, actor: &Actor, id: Uuid) -> Result<Value> {
        actor.platform()?;
        self.0.detail(id, None).await
    }
    pub async fn platform_preview(&self, actor: &Actor, id: Uuid) -> Result<Vec<u8>> {
        actor.platform()?;
        self.0.preview(id, None).await
    }
    pub async fn platform_student_number(&self, actor: &Actor, id: Uuid) -> Result<Value> {
        self.0.student_number(actor, id).await
    }
    pub async fn platform_decision(
        &self,
        actor: &Actor,
        id: Uuid,
        input: Decision,
    ) -> Result<Value> {
        actor.platform()?;
        self.0
            .decide(actor, id, input, DecisionScope::Platform)
            .await
    }
    pub async fn school_list(
        &self,
        actor: &Actor,
        school: Uuid,
        page: &Page,
    ) -> Result<Vec<Value>> {
        self.0.school_list(actor, school, page).await
    }
    pub async fn school_detail(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Value> {
        self.0.school_detail(actor, school, id).await
    }
    pub async fn school_student_number(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> Result<Value> {
        self.0.school_student_number(actor, school, id).await
    }
    pub async fn school_preview(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        material: Uuid,
    ) -> Result<Vec<u8>> {
        self.0.school_preview(actor, school, id, material).await
    }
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
    pub(super) async fn own_list(
        &self,
        actor: &Actor,
        school: Uuid,
        page: &Page,
    ) -> Result<Vec<Value>> {
        self.0.list(Some((actor.id, school)), None, page).await
    }
}
pub fn owner(actor: &Actor) -> Result<(Uuid, Uuid)> {
    Ok((actor.id, own_school(actor)?))
}
