use super::Service;
use crate::business::Actor;
use crate::business::Page;
use crate::business::Result;
use crate::community::domain::case::ResolveCaseInput;
use crate::community::domain::case::{CaseManagementView, CommentReportInput};
use crate::community::south::port::{CaseStore, ContentPolicy};
use serde_json::Value;
use uuid::Uuid;

impl<R: CaseStore + ContentPolicy> Service<R> {
    pub async fn case(
        &self,
        a: &Actor,
        s: Uuid,
        mut input: crate::community::domain::case::ReportInput,
    ) -> Result<Value> {
        a.authorize(s, "member")?;
        input.validate()?;
        self.0.validate_media(s, &input.images).await?;
        self.0.case(a, s, input).await
    }
}

impl<R: CaseStore> Service<R> {
    pub async fn case_detail(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> Result<CaseManagementView> {
        actor.permission(school, "content.case.read")?;
        self.0.case_detail(actor, school, id).await
    }
    pub async fn report_comment(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        mut input: CommentReportInput,
    ) -> Result<Value> {
        actor.authorize(school, "member")?;
        input.validate()?;
        self.0.report_comment(actor, school, id, input).await
    }
    pub async fn cases(&self, a: &Actor, s: Uuid, page: Page) -> Result<Vec<Value>> {
        a.authorize(s, "member")?;
        self.0.cases(a, s, page).await
    }
    pub async fn resolve(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        mut v: ResolveCaseInput,
    ) -> Result<CaseManagementView> {
        a.permission(s, "content.case.resolve")?;
        v.validate()?;
        self.0.resolve(a, s, id, v).await
    }
}
