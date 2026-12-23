use crate::{business::Result, direct_messages::south::port::RetentionStore};

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: RetentionStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn cleanup(&self) -> Result<()> {
        self.0.cleanup().await
    }
}
