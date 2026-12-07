use sqlx::{PgPool, Postgres, Transaction};
use tokio::time::{Instant, timeout_at};

tokio::task_local! {
    static DEADLINE: Instant;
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
    let _stage = super::performance::Stage::new("acquire_and_begin");
    metrics::gauge!("linjian_database_pool_size").set(pool.size() as f64);
    metrics::gauge!("linjian_database_pool_idle").set(pool.num_idle() as f64);
    let result = match DEADLINE.try_with(|deadline| *deadline) {
        Ok(deadline) if deadline <= Instant::now() => Err(sqlx::Error::PoolTimedOut),
        Ok(deadline) => timeout_at(deadline, pool.begin())
            .await
            .unwrap_or(Err(sqlx::Error::PoolTimedOut)),
        Err(_) => pool.begin().await,
    };
    metrics::counter!("linjian_database_transactions_total", "result" => if result.is_ok() { "begun" } else { "begin_failed" }).increment(1);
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
