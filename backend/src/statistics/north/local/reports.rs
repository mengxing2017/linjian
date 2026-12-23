use crate::{
    business::{Actor, Error, Result},
    statistics::{
        domain::{Query, Report},
        south::port::ReportStore,
    },
};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R>(R, Arc<tokio::sync::Semaphore>);
impl<R: ReportStore> Service<R> {
    pub fn new(store: R, concurrency: usize) -> Self {
        Self(store, Arc::new(tokio::sync::Semaphore::new(concurrency)))
    }
    pub async fn report(&self, a: &Actor, s: Option<Uuid>, q: Query) -> Result<Report> {
        if !a.is_admin_browser() {
            return Err(Error::Forbidden);
        }
        if let Some(s) = s {
            a.permission(s, "statistics.school.export")?;
        } else {
            a.platform()?;
        }
        let _permit = self.1.try_acquire().map_err(|_| Error::Unavailable)?;
        tokio::time::timeout(std::time::Duration::from_secs(60), self.0.report(a, s, q))
            .await
            .map_err(|_| Error::Unavailable)?
    }
    pub async fn snapshot(&self, a: &Actor, s: Option<Uuid>, id: Uuid) -> Result<Report> {
        if !a.is_admin_browser() {
            return Err(Error::Forbidden);
        }
        if let Some(s) = s {
            a.permission(s, "statistics.school.read")?;
        } else {
            a.platform()?;
        }
        self.0.snapshot(a, s, id).await
    }
}
