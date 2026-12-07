use linjian_api::observability::database::{
    Workload, acquire, begin, with_deadline, with_workload,
};
use sqlx::postgres::PgPoolOptions;
use std::time::Duration;
use tokio::time::Instant;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn deadlines_cancellation_and_rollback_restore_a_single_pool_slot() {
    let url = std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required");
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(2))
        .connect(&url)
        .await
        .unwrap();
    let held = acquire(&pool).await.unwrap();
    let result = with_workload(
        Workload::Auth,
        with_deadline(Instant::now() + Duration::from_millis(50), acquire(&pool)),
    )
    .await;
    assert!(matches!(result, Err(sqlx::Error::PoolTimedOut)));
    let mut waiting = Box::pin(acquire(&pool));
    assert!(
        tokio::time::timeout(Duration::from_millis(50), &mut waiting)
            .await
            .is_err()
    );
    drop(waiting);
    drop(held);
    let mut transaction = begin(&pool).await.unwrap();
    sqlx::query("CREATE TEMP TABLE linjian_p03_rollback(value integer) ON COMMIT DROP")
        .execute(&mut *transaction)
        .await
        .unwrap();
    assert!(
        sqlx::query("SELECT 1 / 0")
            .execute(&mut *transaction)
            .await
            .is_err()
    );
    drop(transaction);
    let mut connection = acquire(&pool).await.unwrap();
    let value: i32 = sqlx::query_scalar("SELECT 1")
        .fetch_one(&mut *connection)
        .await
        .unwrap();
    assert_eq!(value, 1);
    assert_eq!(pool.size(), 1);
    drop(connection);
    pool.close().await;
}
