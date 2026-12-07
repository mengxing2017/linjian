use crate::business::{Error, Result};
use std::sync::{Arc, OnceLock};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, TryAcquireError};

mod background;
pub use background::{BackgroundJob, background, background_job};

#[derive(Clone, Debug)]
pub struct Budget {
    slots: Arc<Semaphore>,
    operation: &'static str,
}

impl Budget {
    pub fn new(operation: &'static str, capacity: usize) -> Self {
        Self {
            slots: Arc::new(Semaphore::new(capacity)),
            operation,
        }
    }

    pub fn enter(&self) -> Result<OwnedSemaphorePermit> {
        self.slots.clone().try_acquire_owned().map_err(|error| {
            if matches!(error, TryAcquireError::Closed) {
                return Error::Unavailable;
            }
            metrics::counter!("linjian_resource_rejections_total", "resource" => self.operation, "reason" => "active_full")
                .increment(1);
            crate::observability::rejections::resource(self.operation, "active_full");
            Error::ResourceLimited
        })
    }

    pub async fn enter_wait(&self) -> Result<OwnedSemaphorePermit> {
        tokio::time::timeout(
            std::time::Duration::from_secs(15),
            self.slots.clone().acquire_owned(),
        )
        .await
        .map_err(|_| {
            metrics::counter!("linjian_resource_rejections_total", "resource" => self.operation, "reason" => "queue_timeout").increment(1);
            crate::observability::rejections::resource(self.operation, "queue_timeout");
            Error::ResourceLimited
        })?
        .map_err(|_| Error::Unavailable)
    }

    pub async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce() -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let permit = self.enter()?;
        let operation = self.operation;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let started = std::time::Instant::now();
            let result = work();
            tracing::debug!(
                operation,
                elapsed_ms = started.elapsed().as_millis() as u64,
                "blocking work completed"
            );
            result
        })
        .await
        .map_err(|_| Error::Unavailable)?
    }
}

pub fn imports() -> &'static Budget {
    static BUDGET: OnceLock<Budget> = OnceLock::new();
    BUDGET.get_or_init(|| Budget::new("table_import", 2))
}

pub fn file_io() -> &'static Budget {
    static BUDGET: OnceLock<Budget> = OnceLock::new();
    BUDGET.get_or_init(|| Budget::new("file_io", 4))
}

pub fn reports() -> &'static Budget {
    static BUDGET: OnceLock<Budget> = OnceLock::new();
    BUDGET.get_or_init(|| Budget::new("operations_report", 1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn waiting_timeout_is_classified_as_resource_overload() {
        let budget = Budget::new("file_io", 1);
        let _held = budget.enter().unwrap();
        assert!(matches!(
            budget.enter_wait().await,
            Err(Error::ResourceLimited)
        ));
    }

    #[tokio::test]
    async fn closed_budgets_remain_service_errors() {
        let budget = Budget::new("file_io", 1);
        budget.slots.close();
        assert!(matches!(budget.enter(), Err(Error::Unavailable)));
        assert!(matches!(budget.enter_wait().await, Err(Error::Unavailable)));
    }

    #[tokio::test]
    async fn waiting_admission_is_cancellable_and_reuses_released_capacity() {
        let budget = Budget::new("test", 1);
        let held = budget.enter().unwrap();
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(20), budget.enter_wait())
                .await
                .is_err()
        );
        assert!(matches!(budget.enter(), Err(Error::ResourceLimited)));
        drop(held);
        let acquired = budget.enter_wait().await.unwrap();
        assert!(matches!(budget.enter(), Err(Error::ResourceLimited)));
        drop(acquired);
        assert!(budget.enter().is_ok());
    }

    #[tokio::test]
    async fn cancellation_keeps_running_work_counted() {
        let budget = Budget::new("test", 1);
        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let (finish_tx, finish_rx) = std::sync::mpsc::channel();
        let worker_budget = budget.clone();
        let task = tokio::spawn(async move {
            worker_budget
                .run(move || {
                    started_tx.send(()).unwrap();
                    finish_rx.recv().unwrap();
                    Ok(())
                })
                .await
        });
        started_rx.await.unwrap();
        task.abort();
        let _ = task.await;
        assert!(matches!(budget.enter(), Err(Error::ResourceLimited)));
        finish_tx.send(()).unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while budget.slots.available_permits() == 0 {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        assert!(budget.enter().is_ok());
    }

    #[tokio::test]
    async fn errors_and_panics_release_capacity() {
        let budget = Budget::new("test", 1);
        assert!(matches!(
            budget.run(|| Err::<(), _>(Error::Conflict)).await,
            Err(Error::Conflict)
        ));
        assert!(matches!(
            budget.run(|| -> Result<()> { panic!("test") }).await,
            Err(Error::Unavailable)
        ));
        assert!(budget.enter().is_ok());
    }

    #[tokio::test]
    async fn background_workers_share_two_slots() {
        let running = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let peak = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let mut tasks = Vec::new();
        for _ in 0..32 {
            let running = running.clone();
            let peak = peak.clone();
            tasks.push(tokio::spawn(background(async move {
                let count = running.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                peak.fetch_max(count, std::sync::atomic::Ordering::SeqCst);
                tokio::task::yield_now().await;
                running.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
                Ok(())
            })));
        }
        for task in tasks {
            task.await.unwrap().unwrap();
        }
        assert_eq!(peak.load(std::sync::atomic::Ordering::SeqCst), 2);
        assert_eq!(running.load(std::sync::atomic::Ordering::SeqCst), 0);
    }
}
