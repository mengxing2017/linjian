use crate::{
    business::{Actor, Result},
    schools::south::port::MemberBindingStore,
};
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
}

impl<R: MemberBindingStore> Service<R> {
    pub async fn bind(&self, a: &Actor, s: Uuid) -> Result<()> {
        self.0.bind(a, s).await
    }
}
