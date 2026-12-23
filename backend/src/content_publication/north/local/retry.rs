use crate::{
    business::{Actor, Result},
    content_publication::{domain::Retry, south::port::RetryStore},
};
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: RetryStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn retry(&self, actor: &Actor, school: Uuid, id: Uuid, input: Retry) -> Result<()> {
        self.0.retry(actor, school, id, input).await
    }
}
