use crate::business::Actor;
use crate::business::Page;
use crate::business::Result;
use crate::community::domain::case::CaseManagementView;
use crate::community::domain::case::ReportInput;
use crate::community::domain::case::ResolveCaseInput;
use serde_json::Value;
use uuid::Uuid;

pub trait CaseStore: Clone + Send + Sync + 'static {
    fn cases(
        &self,
        a: &Actor,
        s: Uuid,
        page: Page,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn case(
        &self,
        a: &Actor,
        s: Uuid,
        input: ReportInput,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn resolve(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: ResolveCaseInput,
    ) -> impl std::future::Future<Output = Result<CaseManagementView>> + Send;
}
