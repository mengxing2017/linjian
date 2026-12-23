use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    bootstrap,
    business::SessionKind,
    community::domain::hot_posts::{AdminCommand, HotPostPolicy, HotPostsQuery, Period, Settings},
    database,
    miniapp_users::south::adapter::phone_cipher::PhoneCipher,
};
use sqlx::{PgPool, postgres::PgPoolOptions};
use tower::ServiceExt;
use uuid::Uuid;

#[tokio::test]
#[ignore = "explicit isolated LINJIAN_TEST_DATABASE_URL; synthetic capacity benchmark"]
async fn hot_posts_capacity_and_query_plan() {
    let url = std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required");
    let admin = PgPool::connect(&url).await.unwrap();
    let schema = format!("forum_hot_capacity_{}", Uuid::new_v4().simple());
    sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA {schema}")))
        .execute(&admin)
        .await
        .unwrap();
    let scope = schema.clone();
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .after_connect(move |connection, _| {
            let query = format!("SET search_path TO {scope}");
            Box::pin(async move {
                sqlx::query(sqlx::AssertSqlSafe(query))
                    .execute(connection)
                    .await?;
                Ok(())
            })
        })
        .connect(&url)
        .await
        .unwrap();
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "性能测试管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, actor) = IdentityRepository(app.pool.clone())
        .session(
            root,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &actor,
            "热点学校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let other: Uuid = app
        .schools
        .create(
            &actor,
            "其他学校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let empty: Uuid = app
        .schools
        .create(
            &actor,
            "空学校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let reader = linjian_api::miniapp_users::north::local::register(
        &linjian_api::miniapp_users::south::adapter::postgres::Repository(pool.clone()),
        "capacity-app",
        "capacity-reader",
    )
    .await
    .unwrap();
    sqlx::query("INSERT INTO school_memberships(account_id,school_id,role) VALUES($1,$2,'member')")
        .bind(reader)
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    let cipher = PhoneCipher::new(&"12".repeat(32), "test-v1".into()).unwrap();
    sqlx::query("INSERT INTO miniapp_phone_bindings(account_id,status,phone_ciphertext,key_version,country_code,phone_last4,app_id,verified_at,notice_version,revision) VALUES($1,'verified',$2,'test-v1','86','8000','capacity-app',now(),'linjian-phone-v1',1)")
        .bind(reader).bind(cipher.encrypt(reader, "13800138000").unwrap()).execute(&pool).await.unwrap();
    let (token, _) = IdentityRepository(app.pool.clone())
        .session(reader, SessionKind::Miniapp, None)
        .await
        .unwrap();
    let time: chrono::DateTime<chrono::Utc> = sqlx::query_scalar("SELECT now()")
        .fetch_one(&pool)
        .await
        .unwrap();
    let seed = format!(
        include_str!("hot_posts/performance.sql"),
        school = school,
        other = other,
        author = root,
        time = time.to_rfc3339()
    );
    let mut transaction = pool.begin().await.unwrap();
    sqlx::raw_sql(sqlx::AssertSqlSafe(seed))
        .execute(&mut *transaction)
        .await
        .unwrap();
    transaction.commit().await.unwrap();
    sqlx::query("VACUUM ANALYZE").execute(&pool).await.unwrap();
    let version: String = sqlx::query_scalar("SELECT version()")
        .fetch_one(&pool)
        .await
        .unwrap();
    println!(
        "PostgreSQL: {version}; schema={schema}; pool=5; concurrency=20; posts=30000; week candidates=10000; month candidates=20000; likes=130000; comments=110000"
    );
    let first = std::time::Instant::now();
    let initial = app
        .community
        .hot_posts
        .hot_posts(&actor, school, HotPostsQuery::default())
        .await
        .unwrap();
    println!(
        "first read after seed/vacuum analyze: {:?} (not a controlled cold-cache benchmark)",
        first.elapsed()
    );
    assert_eq!(initial.items.len(), 10);
    assert_eq!(initial.items[0].comment_count, 10010);
    assert!(
        app.community
            .hot_posts
            .hot_posts(&actor, empty, HotPostsQuery::default())
            .await
            .unwrap()
            .items
            .is_empty()
    );
    let policy = HotPostPolicy::default();
    let explain = format!(
        "EXPLAIN (ANALYZE, BUFFERS) {}",
        include_str!("../src/community/south/adapter/postgres/hot_posts.sql")
    );
    let plan: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(explain))
        .bind(school)
        .bind(time - policy.window)
        .bind(time)
        .bind(policy.comment_weight)
        .bind(policy.offset_hours)
        .bind(policy.exponent)
        .bind(policy.minimum_engagement)
        .bind(10_i64)
        .bind(actor.id)
        .bind(Vec::<Uuid>::new())
        .bind(10_i64)
        .bind(time)
        .fetch_all(&pool)
        .await
        .unwrap();
    println!("{}", plan.join("\n"));
    app.community
        .hot_posts
        .manage_hot_ranking(
            &actor,
            school,
            AdminCommand::SaveSettings(Settings {
                month_enabled: true,
                ..Settings::default()
            }),
        )
        .await
        .unwrap();
    let router = linjian_api::http::app_router(app);
    let mut over_budget = Vec::new();
    for period in [Period::Week, Period::Month] {
        let mut samples = Vec::new();
        for _ in 0..3 {
            let mut tasks = tokio::task::JoinSet::new();
            for _ in 0..20 {
                let router = router.clone();
                let token = token.clone();
                tasks.spawn(async move {
                    let started = std::time::Instant::now();
                    let response = router
                        .oneshot(
                            Request::builder()
                                .uri(format!(
                                    "/api/v1/schools/{school}/hot-posts?period={}",
                                    period.key()
                                ))
                                .header("authorization", format!("Bearer {token}"))
                                .body(Body::empty())
                                .unwrap(),
                        )
                        .await
                        .unwrap();
                    assert_eq!(response.status(), StatusCode::OK);
                    started.elapsed().as_secs_f64() * 1000.0
                });
            }
            while let Some(sample) = tasks.join_next().await {
                samples.push(sample.unwrap());
            }
        }
        samples.sort_by(f64::total_cmp);
        println!(
            "{}: 60 miniapp HTTP samples, 20 concurrent: p50={:.2}ms p95={:.2}ms max={:.2}ms",
            period.key(),
            samples[29],
            samples[56],
            samples[59]
        );
        if samples[56] > 500.0 {
            over_budget.push(period.key());
        }
    }
    assert!(
        over_budget.is_empty(),
        "{over_budget:?} hot posts p95 exceeds 500ms; isolated schema {schema} retained for diagnosis"
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
