use crate::{
    business::Result,
    content_publication::{
        domain::Failure,
        south::port::{MiniappLinkProvider, PreparationStore},
    },
};

#[derive(Clone)]
pub struct Worker<R> {
    store: R,
}
impl<R: PreparationStore> Worker<R> {
    pub fn new(store: R) -> Self {
        Self { store }
    }
    pub async fn run_with(&self, provider: &impl MiniappLinkProvider) -> Result<bool> {
        let Some(work) = self.store.claim().await? else {
            return Ok(false);
        };
        let result = if !work.needs_link {
            Ok(crate::content_publication::domain::Link {
                value: String::new(),
                generated_at: chrono::Utc::now(),
                expires_at: None,
            })
        } else if work.policy.app_id.is_empty() {
            Err(Failure::blocked("miniapp_not_configured"))
        } else if let Some(link) = self.store.cached_link(&work).await? {
            Ok(link)
        } else if self.store.reserve_link(&work).await? {
            provider.generate(&work).await
        } else {
            Err(Failure::transient("link_generation_in_progress"))
        };
        self.store.finish(&work, result).await?;
        Ok(true)
    }
}
