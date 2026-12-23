use crate::business::{Actor, Page, Result};
use crate::verifications::domain::{Decision, DecisionScope, Submission};
use serde_json::Value;
use std::future::Future;
use uuid::Uuid;

pub trait ApplicationStore: Clone + Send + Sync {
    fn policy(&self) -> Value;
    fn upload(
        &self,
        actor: &Actor,
        school: Uuid,
        purpose: &str,
        bytes: Vec<u8>,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn list(
        &self,
        owner: Option<(Uuid, Uuid)>,
        school: Option<Uuid>,
        page: &Page,
    ) -> impl Future<Output = Result<Vec<Value>>> + Send;
    fn detail(
        &self,
        id: Uuid,
        owner: Option<(Uuid, Uuid)>,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn school_list(
        &self,
        actor: &Actor,
        school: Uuid,
        page: &Page,
    ) -> impl Future<Output = Result<Vec<Value>>> + Send;
    fn school_detail(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn school_preview(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        material: Uuid,
    ) -> impl Future<Output = Result<Vec<u8>>> + Send;
    fn school_student_number(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn submit(
        &self,
        actor: &Actor,
        school: Uuid,
        input: Submission,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn decide(
        &self,
        actor: &Actor,
        id: Uuid,
        input: Decision,
        scope: DecisionScope,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn preview(
        &self,
        id: Uuid,
        owner: Option<(Uuid, Uuid)>,
    ) -> impl Future<Output = Result<Vec<u8>>> + Send;
    fn student_number(&self, actor: &Actor, id: Uuid)
    -> impl Future<Output = Result<Value>> + Send;
}

pub trait QualificationStore: Clone + Send + Sync {
    fn qualifications(
        &self,
        actor: &Actor,
        school: Uuid,
    ) -> impl Future<Output = Result<Vec<Value>>> + Send;
    fn remove(
        &self,
        actor: &Actor,
        id: Uuid,
        school: Option<Uuid>,
        reason: Option<&str>,
    ) -> impl Future<Output = Result<()>> + Send;
}

pub trait MaintenanceStore: Clone + Send + Sync {
    fn cleanup(&self) -> impl Future<Output = Result<()>> + Send;
}
