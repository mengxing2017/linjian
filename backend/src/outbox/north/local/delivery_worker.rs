use crate::{
    outbox::south::port::{OutboxStore, SourceTransport},
    source_access::domain::Result,
};

#[derive(Clone)]
pub struct Worker<R> {
    store: R,
}
impl<R: OutboxStore> Worker<R> {
    pub fn new(store: R) -> Self {
        Self { store }
    }
    pub async fn run_with(&self, transport: &impl SourceTransport) -> Result<bool> {
        let prepared = self.store.prepare().await?;
        let Some(delivery) = self.store.claim().await? else {
            return Ok(prepared);
        };
        if !self.store.ready_to_send(&delivery).await? {
            return Ok(true);
        }
        let result = transport.deliver(&delivery).await;
        self.store.finish(&delivery, result).await?;
        Ok(true)
    }
}
