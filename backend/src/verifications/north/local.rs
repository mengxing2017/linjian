use crate::business::{Actor, Page, Result, text};
use crate::verifications::{
    domain::{Decision, DecisionScope, Submission, own_school},
    south::{adapter::postgres::Repository, port::Store},
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R = Repository>(pub R);

impl Service {
    pub fn owner(actor: &Actor) -> Result<(Uuid, Uuid)> {
        Ok((actor.id, own_school(actor)?))
    }
}

impl<R: Store> Service<R> {
    pub fn policy(&self, actor: &Actor) -> Result<Value> {
        own_school(actor)?;
        Ok(self.0.policy())
    }

    pub async fn upload(&self, actor: &Actor, purpose: &str, bytes: Vec<u8>) -> Result<Value> {
        self.0
            .upload(actor, own_school(actor)?, purpose, bytes)
            .await
    }

    pub async fn own_list(&self, actor: &Actor, page: &Page) -> Result<(Vec<Value>, Vec<Value>)> {
        let school = own_school(actor)?;
        let items = self.0.list(Some((actor.id, school)), None, page).await?;
        let qualifications = self.0.qualifications(actor, school).await?;
        Ok((items, qualifications))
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

    pub async fn cancel_merchant(&self, actor: &Actor, id: Uuid) -> Result<()> {
        self.0
            .remove(actor, id, Some(own_school(actor)?), None)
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

    pub async fn platform_revoke(&self, actor: &Actor, id: Uuid, reason: &str) -> Result<()> {
        actor.platform()?;
        self.0
            .remove(actor, id, None, Some(&text(reason, 1, 500)?))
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

    pub fn store(&self) -> &impl Store {
        &self.0
    }

    pub async fn cleanup(&self) -> Result<()> {
        self.0.cleanup().await
    }
}
