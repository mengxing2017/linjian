//! Reproduce notification-summary plans and latency in a disposable database only.
use linjian_api::{
    bootstrap, business::SessionKind, database,
    identity::south::adapter::postgres::Repository as IdentityRepository,
};
use postgresql_embedded::{BOOTSTRAP_SUPERUSER, PostgreSQL, SettingsBuilder, V17};
use serde_json::Value;
use sqlx::postgres::PgPoolOptions;
use std::time::Instant;
use uuid::Uuid;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut pg = PostgreSQL::new(
        SettingsBuilder::new()
            .host("127.0.0.1")
            .port(0)
            .username(BOOTSTRAP_SUPERUSER)
            .temporary(true)
            .version(V17.clone())
            .build(),
    );
    pg.setup().await?;
    pg.start().await?;
    let result = async {
        pg.create_database("linjian_notification_probe").await?;
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .connect(&pg.settings().url("linjian_notification_probe"))
            .await?;
        database::migrate(&pool).await?;
        let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
        let identity = IdentityRepository(pool.clone());
        let root = app.managed_accounts.bootstrap("probe-root", "测试管理员", "probe-only-password-123", true).await?;
        let (_, admin) = identity.session(root, SessionKind::AdminBrowser, Some("http://localhost:5173")).await?;
        let school: Uuid = app.schools.create(&admin, "性能测试校", 23.1, 113.3, ["广东省", "广州市", "天河区"]).await?["id"].as_str().unwrap().parse()?;
        let user = linjian_api::miniapp_users::north::local::register(
            &linjian_api::miniapp_users::south::adapter::postgres::Repository(pool.clone()), "probe-app", "probe-student",
        ).await?;
        let (_, actor) = identity.session(user, SessionKind::Miniapp, None).await?;
        app.school_member_binding.bind(&actor, school).await?;
        let (_, actor) = identity.session(user, SessionKind::Miniapp, None).await?;
        let notifications = &app.community.account_notifications;
        let visibility = format!(
            "n.account_id=$2 AND ((n.scope='account' AND n.kind='school_change_result') OR (n.scope='school' AND ({}) AND EXISTS(SELECT 1 FROM schools s JOIN school_memberships m ON m.school_id=s.id WHERE s.id=$1 AND s.active AND m.account_id=$2 AND m.role<>'revoked')))",
            include_str!("../src/community/south/adapter/postgres/notification_visibility.sql"),
        );
        let query = format!("SELECT count(*) AS total,count(*) FILTER(WHERE n.kind='comment') AS comment,count(*) FILTER(WHERE n.kind='like') AS likes,count(*) FILTER(WHERE n.kind='follow') AS follow,count(*) FILTER(WHERE n.kind IN ('moderation','school_change_result')) AS system FROM notifications n WHERE ({visibility}) AND n.read_at IS NULL");
        let jit: bool = sqlx::query_scalar("SELECT pg_jit_available()") .fetch_one(&pool).await?;
        println!("JIT_AVAILABLE {jit}");
        let plan: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) {query}"))).bind(school).bind(user).fetch_one(&pool).await?;
        println!("ORIGINAL_PLAN {}", serde_json::to_string(&plan)?);
        for pass in 0..5 {
            let started = Instant::now();
            let summary = notifications.account_notification_summary(&actor).await?;
            println!("SUMMARY pass={pass} elapsed_ms={:.3} unread={}", started.elapsed().as_secs_f64()*1000.0, summary.unread_count);
        }
        let mut reader = pool.begin().await?;
        sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR SHARE").bind(user).execute(&mut *reader).await?;
        sqlx::query("SELECT account_id FROM miniapp_users WHERE account_id=$1 FOR SHARE").bind(user).execute(&mut *reader).await?;
        tokio::join!(async {
            let started = Instant::now();
            let summary = notifications.account_notification_summary(&actor).await.unwrap();
            println!("CONCURRENT_READER elapsed_ms={:.3} unread={}", started.elapsed().as_secs_f64()*1000.0, summary.unread_count);
        }, async {
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
            reader.commit().await.unwrap();
        });
        sqlx::query("INSERT INTO notifications(id,school_id,account_id,kind) SELECT gen_random_uuid(),$1,$2,'follow' FROM generate_series(1,10000)").bind(school).bind(user).execute(&pool).await?;
        sqlx::query("ANALYZE notifications").execute(&pool).await?;
        let plan: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) {query}"))).bind(school).bind(user).fetch_one(&pool).await?;
        println!("LARGE_ORIGINAL_PLAN {}", serde_json::to_string(&plan)?);
        let optimized = include_str!("../src/community/south/adapter/postgres/account_notification_summary.sql");
        let plan: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) {optimized}"))).bind(school).bind(user).fetch_one(&pool).await?;
        println!("LARGE_OPTIMIZED_PLAN {}", serde_json::to_string(&plan)?);
        for pass in 0..5 {
            let started = Instant::now();
            let summary = notifications.account_notification_summary(&actor).await?;
            println!("LARGE_SUMMARY pass={pass} elapsed_ms={:.3} unread={}", started.elapsed().as_secs_f64()*1000.0, summary.unread_count);
        }
        pool.close().await;
        Ok::<_, Box<dyn std::error::Error>>(())
    }.await;
    let stopped = pg.stop().await;
    result?;
    stopped?;
    Ok(())
}
