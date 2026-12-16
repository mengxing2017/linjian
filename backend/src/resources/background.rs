use super::Budget;
use crate::{
    business::{Error, Result},
    observability::database::{self, Workload},
};
use std::{future::Future, sync::OnceLock, time::Instant};

tokio::task_local! {
    static CURRENT: BackgroundJob;
}

#[derive(Clone, Copy, Debug)]
pub enum BackgroundJob {
    AccountCleanup,
    ReceiptCleanup,
    SessionCleanup,
    OnboardingCleanup,
    DirectMessageCleanup,
    SchoolChangeCleanup,
    VerificationCleanup,
    MediaCleanup,
    ImportCleanup,
    AvatarCleanup,
    OperationCleanup,
    Publication,
    Outbox,
    StatisticsMaintenance,
    StatisticsRegistration,
    StatisticsFlush,
    StatisticsCoverage,
    Other,
}

impl BackgroundJob {
    fn name(self) -> &'static str {
        match self {
            Self::AccountCleanup => "account_cleanup",
            Self::ReceiptCleanup => "receipt_cleanup",
            Self::SessionCleanup => "session_cleanup",
            Self::OnboardingCleanup => "onboarding_cleanup",
            Self::DirectMessageCleanup => "direct_message_cleanup",
            Self::SchoolChangeCleanup => "school_change_cleanup",
            Self::VerificationCleanup => "verification_cleanup",
            Self::MediaCleanup => "media_cleanup",
            Self::ImportCleanup => "import_cleanup",
            Self::AvatarCleanup => "avatar_cleanup",
            Self::OperationCleanup => "operation_cleanup",
            Self::Publication => "publication",
            Self::Outbox => "outbox",
            Self::StatisticsMaintenance => "statistics_maintenance",
            Self::StatisticsRegistration => "statistics_registration",
            Self::StatisticsFlush => "statistics_flush",
            Self::StatisticsCoverage => "statistics_coverage",
            Self::Other => "other",
        }
    }

    fn workload(self) -> Workload {
        match self {
            Self::StatisticsMaintenance
            | Self::StatisticsRegistration
            | Self::StatisticsFlush
            | Self::StatisticsCoverage => Workload::Collector,
            _ => Workload::Background,
        }
    }
}

struct Attempt {
    job: BackgroundJob,
    started: Instant,
    admitted: Option<Instant>,
    result: &'static str,
}

impl Attempt {
    fn new(job: BackgroundJob) -> Self {
        metrics::gauge!("linjian_background_jobs", "job" => job.name(), "state" => "waiting")
            .increment(1.0);
        Self {
            job,
            started: Instant::now(),
            admitted: None,
            result: "cancelled",
        }
    }

    fn admit(&mut self) {
        metrics::histogram!("linjian_background_wait_seconds", "job" => self.job.name())
            .record(self.started.elapsed().as_secs_f64());
        metrics::gauge!("linjian_background_jobs", "job" => self.job.name(), "state" => "waiting")
            .decrement(1.0);
        metrics::gauge!("linjian_background_jobs", "job" => self.job.name(), "state" => "active")
            .increment(1.0);
        self.admitted = Some(Instant::now());
    }
}

impl Drop for Attempt {
    fn drop(&mut self) {
        if let Some(admitted) = self.admitted {
            metrics::gauge!("linjian_background_jobs", "job" => self.job.name(), "state" => "active").decrement(1.0);
            metrics::histogram!("linjian_background_execution_seconds", "job" => self.job.name(), "result" => self.result).record(admitted.elapsed().as_secs_f64());
        } else {
            metrics::gauge!("linjian_background_jobs", "job" => self.job.name(), "state" => "waiting").decrement(1.0);
        }
        metrics::counter!("linjian_background_results_total", "job" => self.job.name(), "result" => self.result).increment(1);
    }
}

impl Budget {
    async fn background<T>(
        &self,
        job: BackgroundJob,
        work: impl Future<Output = Result<T>>,
    ) -> Result<T> {
        if CURRENT.try_with(|_| ()).is_ok() {
            return Err(Error::Configuration(
                "nested background admission is not allowed".into(),
            ));
        }
        let mut attempt = Attempt::new(job);
        let _permit = self
            .slots
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| Error::Unavailable)?;
        attempt.admit();
        let result = database::with_workload(job.workload(), CURRENT.scope(job, work)).await;
        attempt.result = if result.is_ok() { "success" } else { "failed" };
        result
    }
}

pub async fn background_job<T>(
    job: BackgroundJob,
    work: impl Future<Output = Result<T>>,
) -> Result<T> {
    static BUDGET: OnceLock<Budget> = OnceLock::new();
    BUDGET
        .get_or_init(|| Budget::new("background_job", 2))
        .background(job, work)
        .await
}

pub async fn background<T>(work: impl Future<Output = Result<T>>) -> Result<T> {
    background_job(BackgroundJob::Other, work).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn nested_background_admission_fails_without_waiting_or_running_work() {
        let budget = Budget::new("test", 1);
        budget
            .background(BackgroundJob::Outbox, async {
                assert_eq!(database::workload(), Workload::Background);
                let result = background_job::<()>(BackgroundJob::StatisticsFlush, async {
                    panic!("nested work must not run");
                });
                assert!(matches!(result.await, Err(Error::Configuration(_))));
                Ok(())
            })
            .await
            .unwrap();
        assert_eq!(budget.slots.available_permits(), 1);
    }

    #[tokio::test]
    async fn queued_work_is_not_polled_and_cancellation_restores_capacity() {
        let budget = Budget::new("test", 1);
        let permit = budget.slots.clone().acquire_owned().await.unwrap();
        let mut waiting = Box::pin(budget.background::<()>(
            BackgroundJob::StatisticsFlush,
            async {
                panic!("waiting work must not run");
            },
        ));
        assert!(futures_util::poll!(&mut waiting).is_pending());
        drop(waiting);
        drop(permit);
        let mut active = Box::pin(budget.background(BackgroundJob::StatisticsFlush, async {
            assert_eq!(database::workload(), Workload::Collector);
            std::future::pending::<Result<()>>().await
        }));
        assert!(futures_util::poll!(&mut active).is_pending());
        assert_eq!(budget.slots.available_permits(), 0);
        drop(active);
        assert_eq!(budget.slots.available_permits(), 1);
        assert_eq!(database::workload(), Workload::Unspecified);
    }
}
