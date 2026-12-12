use super::workflow::actor;
use crate::{PgPool, Uuid, bootstrap, database, isolated};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn service_cutover_preserves_statistics_and_archives_external_config_atomically() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("service_cutover_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::MIGRATOR.run_to(22, &pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = actor(&app, "cutover-root").await;
    app.schools
        .create(
            &root,
            "迁移测试学校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap();
    sqlx::raw_sql(include_str!("service_cutover_fixture.sql"))
        .execute(&pool)
        .await
        .unwrap();

    sqlx::query("ALTER TABLE operation_resources ADD CONSTRAINT force_cutover_failure CHECK (title <> 'legacy link' OR active)")
        .execute(&pool).await.unwrap();
    assert!(matches!(
        database::migrate(&pool).await,
        Err(sqlx::migrate::MigrateError::ExecuteMigration(_, 23))
    ));
    let untouched: bool = sqlx::query_scalar("SELECT NOT EXISTS(SELECT 1 FROM _sqlx_migrations WHERE version>=23) AND to_regclass('legacy_service_v23_archive') IS NULL AND (SELECT count(*) FROM operation_metric_events)=2 AND (SELECT active FROM operation_resources WHERE title='legacy link')")
        .fetch_one(&pool).await.unwrap();
    assert!(untouched);
    sqlx::query("ALTER TABLE operation_resources DROP CONSTRAINT force_cutover_failure")
        .execute(&pool)
        .await
        .unwrap();

    database::migrate(&pool).await.unwrap();
    database::migrate(&pool).await.unwrap();
    let preserved: bool = sqlx::query_scalar("SELECT
        (SELECT array_agg(views ORDER BY views) FROM operation_daily_metrics)=ARRAY[2,7]::bigint[]
        AND (SELECT count(*) FROM operation_report_snapshots)=1
        AND (SELECT count(*) FROM operation_metric_events WHERE placement='home_banner')=1
        AND (SELECT count(*) FROM operation_action_events)=1
        AND (SELECT active FROM operation_resources WHERE title='banner')
        AND (SELECT NOT active AND action->>'kind'='none' FROM operation_resources WHERE title='legacy link')
        AND (SELECT count(*) FROM legacy_service_v23_archive)=8
        AND (SELECT payload->'action'->>'kind' FROM legacy_service_v23_archive WHERE source_table='operation_resources')='target_channel'
        AND (SELECT count(*) FROM _sqlx_migrations WHERE version IN (23,24) AND success)=2")
        .fetch_one(&pool).await.unwrap();
    assert!(preserved);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
