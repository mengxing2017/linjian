use crate::{
    business::{Actor, Result},
    operations::south::port::DisplayStore,
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: DisplayStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn read(&self, actor: &Actor, scope: Option<Uuid>) -> Result<Value> {
        self.0.display(actor, scope).await
    }
}
