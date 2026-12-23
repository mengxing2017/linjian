use crate::{business::Result, verifications::south::port::MaintenanceStore};

#[derive(Clone)]
pub struct Service<R>(R);
impl<R: MaintenanceStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn cleanup(&self) -> Result<()> {
        self.0.cleanup().await
    }
}
