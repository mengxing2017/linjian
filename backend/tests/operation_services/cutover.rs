use super::workflow::actor;
use crate::{PgPool, SchoolFixtures, Uuid, bootstrap, database, isolated, json};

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

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn platform_service_migration_preserves_current_approved_versions_and_retires_school_grants()
{
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("platform_service_upgrade_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::MIGRATOR.run_to(30, &pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = actor(&app, "upgrade-root").await;
    let school = app
        .schools
        .create(
            &root,
            "升级测试学校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse::<Uuid>()
        .unwrap();
    let manager = app
        .identity
        .bootstrap(
            "upgrade-manager",
            "学校管理员",
            "test-password-at-least-12",
            false,
        )
        .await
        .unwrap();
    app.schools
        .grant(&root, school, manager, "admin")
        .await
        .unwrap();
    sqlx::query("INSERT INTO school_member_permission_overrides(school_id,account_id,permission_key,effect,updated_by) VALUES($1,$2,'operation.shortcut.update','allow',$3)")
        .bind(school).bind(manager).bind(root.id).execute(&pool).await.unwrap();
    let mut version_ids = Vec::new();
    let mut transaction = pool.begin().await.unwrap();
    for (state, short_link) in [
        ("approved", "#小程序://校园 图书馆/Fixture_Token-2"),
        ("pending", "mp://PendingToken"),
        ("approved", "https://invalid.example/test"),
    ] {
        let entry = Uuid::new_v4();
        let version = Uuid::new_v4();
        sqlx::query("INSERT INTO operation_resources(id,school_id,kind,title,image_ref,action,target_version_id,active) VALUES($1,$2,'shortcut','存量服务','{\"kind\":\"builtin\",\"name\":\"service\"}','{\"kind\":\"external\"}',$3,true)")
            .bind(entry).bind(school).bind(version).execute(&mut *transaction).await.unwrap();
        sqlx::query("INSERT INTO operation_entry_versions(id,entry_id,version_number,content_digest,config,state,creator_id) VALUES($1,$2,1,'test',$3,$4,$5)")
            .bind(version).bind(entry).bind(json!({"action":{"kind":"mini_program","short_link":short_link}})).bind(state).bind(root.id).execute(&mut *transaction).await.unwrap();
        version_ids.push(version);
    }
    sqlx::query("INSERT INTO operation_entry_reviews(id,version_id,actor_id,decision,reason) VALUES(gen_random_uuid(),$1,$2,'approve','历史审批')")
        .bind(version_ids[0]).bind(root.id).execute(&mut *transaction).await.unwrap();
    transaction.commit().await.unwrap();

    database::migrate(&pool).await.unwrap();
    for (version, state, active) in [
        (version_ids[0], "ready", true),
        (version_ids[1], "pending", false),
        (version_ids[2], "approved", false),
    ] {
        let row: (String, bool) = sqlx::query_as("SELECT version.state, entry.active FROM operation_resources entry JOIN operation_entry_versions version ON version.id=entry.target_version_id WHERE version.id=$1")
            .bind(version).fetch_one(&pool).await.unwrap();
        assert_eq!(row, (state.to_owned(), active));
    }
    let preserved_and_revoked: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM operation_entry_reviews WHERE version_id=$1) AND NOT EXISTS(SELECT 1 FROM school_member_permission_overrides WHERE account_id=$2) AND NOT forum_has_permission($2,$3,'operation.shortcut.update') AND forum_has_permission($2,$3,'operation.report.read')")
        .bind(version_ids[0]).bind(manager).bind(school).fetch_one(&pool).await.unwrap();
    assert!(preserved_and_revoked);
    let catalog: serde_json::Value = sqlx::query_scalar("SELECT forum_permission_catalog()")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        catalog,
        json!(linjian_api::schools::domain::permissions::catalog())
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
