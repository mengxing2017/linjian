use crate::business::{Actor, Result, SessionKind};
use crate::identity::south::port::AuthenticationStore;

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: AuthenticationStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn authenticate(&self, token: &str, kind: SessionKind) -> Result<Actor> {
        self.0.authenticate(token, kind).await
    }
}
