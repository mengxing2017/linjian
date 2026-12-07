use sqlx::{PgPool, Postgres, Transaction};
use tokio::time::{Instant, timeout_at};

tokio::task_local! {
    static DEADLINE: Instant;
    static WORKLOAD: Workload;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Workload {
    Auth,
    Read,
    Write,
    Other,
    Background,
    Collector,
    Unspecified,
}

impl Workload {
    pub fn name(self) -> &'static str {
        match self {
            Self::Auth => "auth",
            Self::Read => "read",
            Self::Write => "write",
            Self::Other => "other",
            Self::Background => "background",
            Self::Collector => "collector",
            Self::Unspecified => "unspecified",
        }
    }

    pub fn for_class(class: &str) -> Self {
        match class {
            "read" => Self::Read,
            "write" => Self::Write,
            _ => Self::Other,
        }
    }
}

pub fn workload() -> Workload {
    WORKLOAD
        .try_with(|value| *value)
        .unwrap_or(Workload::Unspecified)
}

pub async fn with_workload<T>(value: Workload, work: impl std::future::Future<Output = T>) -> T {
    WORKLOAD.scope(value, work).await
}

struct Acquisition {
    operation: &'static str,
    workload: Workload,
    started: std::time::Instant,
    result: &'static str,
}

impl Acquisition {
    fn new(operation: &'static str) -> Self {
        Self {
            operation,
            workload: workload(),
            started: std::time::Instant::now(),
            result: "cancelled",
        }
    }

    fn finish<T>(&mut self, result: &Result<T, sqlx::Error>) {
        self.result = match result {
            Ok(_) => "success",
            Err(sqlx::Error::PoolTimedOut) => {
                if DEADLINE
                    .try_with(|deadline| *deadline <= Instant::now())
                    .unwrap_or(false)
                {
                    "deadline"
                } else {
                    "timeout"
                }
            }
            Err(sqlx::Error::PoolClosed) => "closed",
            Err(_) => "failed",
        };
    }
}

impl Drop for Acquisition {
    fn drop(&mut self) {
        metrics::counter!("linjian_database_pool_requests_total", "operation" => self.operation, "workload" => self.workload.name(), "result" => self.result).increment(1);
        metrics::histogram!("linjian_database_pool_request_seconds", "operation" => self.operation, "workload" => self.workload.name(), "result" => self.result).record(self.started.elapsed().as_secs_f64());
    }
}

pub struct Checkout {
    kind: &'static str,
    workload: Workload,
    started: std::time::Instant,
}

impl Checkout {
    pub fn new(kind: &'static str) -> Self {
        let workload = workload();
        metrics::gauge!("linjian_database_observed_leases", "kind" => kind, "workload" => workload.name()).increment(1.0);
        Self {
            kind,
            workload,
            started: std::time::Instant::now(),
        }
    }
}

impl Drop for Checkout {
    fn drop(&mut self) {
        metrics::gauge!("linjian_database_observed_leases", "kind" => self.kind, "workload" => self.workload.name()).decrement(1.0);
        metrics::histogram!("linjian_database_observed_hold_seconds", "kind" => self.kind, "workload" => self.workload.name()).record(self.started.elapsed().as_secs_f64());
    }
}

pub fn pool_options(maximum: u32, timeout: std::time::Duration) -> sqlx::postgres::PgPoolOptions {
    sqlx::postgres::PgPoolOptions::new()
        .max_connections(maximum)
        .acquire_timeout(timeout)
        .acquire_time_level(log::LevelFilter::Trace)
        .acquire_slow_level(log::LevelFilter::Warn)
        .after_connect(|_, _| {
            Box::pin(async {
                metrics::counter!("linjian_database_connections_opened_total").increment(1);
                Ok(())
            })
        })
}

pub async fn with_deadline<T>(deadline: Instant, work: impl std::future::Future<Output = T>) -> T {
    DEADLINE.scope(deadline, work).await
}

pub async fn begin(pool: &PgPool) -> Result<Transaction<'static, Postgres>, sqlx::Error> {
    let mut acquisition = Acquisition::new("begin");
    let _stage = super::performance::Stage::new("acquire_and_begin");
    metrics::gauge!("linjian_database_pool_size").set(pool.size() as f64);
    metrics::gauge!("linjian_database_pool_idle").set(pool.num_idle() as f64);
    let result = bounded(pool.begin()).await;
    acquisition.finish(&result);
    metrics::counter!("linjian_database_transactions_total", "result" => if result.is_ok() { "begun" } else { "begin_failed" }).increment(1);
    result
}

async fn bounded<T>(
    work: impl std::future::Future<Output = Result<T, sqlx::Error>>,
) -> Result<T, sqlx::Error> {
    match DEADLINE.try_with(|deadline| *deadline) {
        Ok(deadline) if deadline <= Instant::now() => Err(sqlx::Error::PoolTimedOut),
        Ok(deadline) => timeout_at(deadline, work)
            .await
            .unwrap_or(Err(sqlx::Error::PoolTimedOut)),
        Err(_) => work.await,
    }
}

pub async fn acquire(pool: &PgPool) -> Result<sqlx::pool::PoolConnection<Postgres>, sqlx::Error> {
    let mut acquisition = Acquisition::new("acquire");
    let result = bounded(pool.acquire()).await;
    acquisition.finish(&result);
    result
}

pub async fn commit(transaction: Transaction<'_, Postgres>) -> Result<(), sqlx::Error> {
    let _stage = super::performance::Stage::new("commit");
    let result = transaction.commit().await;
    metrics::counter!("linjian_database_transactions_total", "result" => if result.is_ok() { "committed" } else { "commit_failed" }).increment(1);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn workload_scopes_restore_the_parent_without_leaking_to_other_tasks() {
        assert_eq!(workload(), Workload::Unspecified);
        with_workload(Workload::Write, async {
            assert_eq!(workload(), Workload::Write);
            with_workload(Workload::Auth, async {
                assert_eq!(workload(), Workload::Auth);
            })
            .await;
            assert_eq!(workload(), Workload::Write);
            assert_eq!(
                tokio::spawn(async { workload() }).await.unwrap(),
                Workload::Unspecified
            );
        })
        .await;
        assert_eq!(workload(), Workload::Unspecified);
    }

    #[test]
    fn cancelled_acquisition_and_lease_are_recorded_in_the_original_scope() {
        let recorder = metrics_exporter_prometheus::PrometheusBuilder::new().build_recorder();
        let handle = recorder.handle();
        metrics::with_local_recorder(&recorder, || {
            let mut pending = Box::pin(with_workload(Workload::Auth, async {
                let _request = Acquisition::new("acquire");
                let _lease = Checkout::new("test");
                std::future::pending::<()>().await;
            }));
            let waker = futures_util::task::noop_waker();
            let mut context = std::task::Context::from_waker(&waker);
            assert!(std::future::Future::poll(pending.as_mut(), &mut context).is_pending());
        });
        let output = handle.render();
        assert!(
            output.contains("operation=\"acquire\",workload=\"auth\",result=\"cancelled\""),
            "{output}"
        );
        assert!(
            output.contains("linjian_database_observed_leases{kind=\"test\",workload=\"auth\"} 0"),
            "{output}"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn expired_request_does_not_start_a_database_connection() {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://unused:unused@127.0.0.1/unused")
            .unwrap();
        let result = with_deadline(Instant::now(), begin(&pool)).await;
        assert!(matches!(result, Err(sqlx::Error::PoolTimedOut)));
        assert_eq!(pool.size(), 0);
        pool.close().await;
    }
}
