use crate::{
    business::{Actor, Result},
    content_publication::{
        domain::{Failure, Policy, Retry},
        south::{
            adapter::postgres::Repository,
            port::{MiniappLinkProvider, PreparationStore, RetryStore},
        },
    },
};
use sqlx::PgPool;
use uuid::Uuid;
#[derive(Clone)]
pub struct Service<R: RetryStore = Repository>(pub R);
impl<R: RetryStore> Service<R> {
    pub async fn retry(&self, actor: &Actor, school: Uuid, id: Uuid, input: Retry) -> Result<()> {
        self.0.retry(actor, school, id, input).await
    }
}

#[derive(Clone)]
pub struct Worker {
    pub store: Repository,
}
impl Worker {
    pub fn new(pool: PgPool) -> Result<Self> {
        Policy::from_env()?;
        Ok(Self {
            store: Repository(pool),
        })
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
