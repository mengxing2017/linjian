use super::super::domain::{Failure, Link, Preparation};
use crate::business::Result;
pub trait RetryStore {
    fn retry(
        &self,
        actor: &crate::business::Actor,
        school: uuid::Uuid,
        id: uuid::Uuid,
        input: super::super::domain::Retry,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
}
pub trait MiniappLinkProvider: Send + Sync {
    fn generate(
        &self,
        work: &Preparation,
    ) -> impl std::future::Future<Output = std::result::Result<Link, Failure>> + Send;
}
pub trait PreparationStore {
    fn cached_link(&self, work: &Preparation) -> impl Future<Output = Result<Option<Link>>> + Send;
    fn reserve_link(&self, work: &Preparation) -> impl Future<Output = Result<bool>> + Send;
    fn claim(&self) -> impl std::future::Future<Output = Result<Option<Preparation>>> + Send;
    fn finish(
        &self,
        work: &Preparation,
        result: std::result::Result<Link, Failure>,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
}
