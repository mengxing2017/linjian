use crate::{
    Body, PgPool, Request, ServiceExt, StatusCode, Uuid, bootstrap, database, isolated, json,
    phone_bindings_tests,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::SessionKind,
    miniapp_users::south::port::RegistrationStore,
    statistics::domain::{ActivityStatus, Query},
};
#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn statistics_scope_registration_snapshot_and_activity_are_isolated() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("statistics_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap(
            "statistics-root",
            "系统统计管理员",
            "test-password-at-least-12",
            true,
        )
        .await
        .unwrap();
    let (root_token, actor) = IdentityRepository(app.pool.clone())
        .session(
            root,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let activity_query = || Query {
        view: Some("activity".into()),
        period: Some("month".into()),
        ..Default::default()
    };
    let empty = app
        .statistics_reports
        .report(&actor, None, activity_query())
        .await
        .unwrap();
    assert_eq!(empty.summary.active_users, Some(0));
    assert_eq!(empty.summary.registered_participants, Some(0));
    assert_eq!(
        empty.coverage.activity_status,
        Some(ActivityStatus::Complete)
    );
    assert!(empty.coverage.reasons.is_empty());

    let run_id = Uuid::new_v4();
    sqlx::query("INSERT INTO statistics_activity_runs(id,started_at,sealed_at,heartbeat_at) VALUES($1,now(),now(),now())")
        .bind(run_id).execute(&pool).await.unwrap();
    let collecting = app
        .statistics_reports
        .report(&actor, None, activity_query())
        .await
        .unwrap();
    assert_eq!(collecting.summary.active_users, Some(0));
    assert!(collecting.coverage.activity_until.is_some());

    sqlx::query("UPDATE statistics_activity_runs SET failed=true WHERE id=$1")
        .bind(run_id)
        .execute(&pool)
        .await
        .unwrap();
    let failed = app
        .statistics_reports
        .report(&actor, None, activity_query())
        .await
        .unwrap();
    assert_eq!(failed.summary.active_users, None);
    assert_eq!(failed.coverage.activity_status, Some(ActivityStatus::Gap));
    sqlx::query("DELETE FROM statistics_activity_runs WHERE id=$1")
        .bind(run_id)
        .execute(&pool)
        .await
        .unwrap();

    // A freshly migrated empty database has complete zero counts, including
    // the part of each calendar period before installation and its comparison.
    for period in ["day", "month", "year"] {
        for (view, metric) in [("content", "posts"), ("registration", "registrations")] {
            let empty = app
                .statistics_reports
                .report(
                    &actor,
                    None,
                    Query {
                        view: Some(view.into()),
                        period: Some(period.into()),
                        comparison: Some(if period == "year" { "year" } else { "previous" }.into()),
                        ..Default::default()
                    },
                )
                .await
                .unwrap();
            assert!(empty.coverage.content);
            assert!(empty.coverage.registration);
            let comparison = &empty.comparisons[0].changes[metric];
            assert_eq!(comparison.current, Some(0));
            assert_eq!(comparison.previous, Some(0));
            assert_eq!(comparison.state, "unchanged");
        }
    }
    let s: Uuid = app
        .schools
        .create(
            &actor,
            "统计甲校",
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
            "统计乙校",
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
    let input = || {
        serde_json::from_value(
            json!({"title":"统计内容","content":"统计正文","image_asset_ids":[],"tags":["校园"]}),
        )
        .unwrap()
    };
    let p = app
        .community
        .post_commands
        .post(&actor, s, None, input())
        .await
        .unwrap();
    app.community
        .post_commands
        .post(&actor, other, None, input())
        .await
        .unwrap();
    let user = linjian_api::miniapp_users::south::adapter::postgres::Repository(pool.clone())
        .register("statistics-app", "openid")
        .await
        .unwrap();
    assert_eq!(
        user,
        linjian_api::miniapp_users::south::adapter::postgres::Repository(pool.clone())
            .register("statistics-app", "openid")
            .await
            .unwrap()
    );
    sqlx::query("UPDATE accounts SET bound_school_id=$2 WHERE id=$1")
        .bind(user)
        .bind(s)
        .execute(&pool)
        .await
        .unwrap();
    let observed = app
        .statistics_reports
        .report(&actor, None, Query::default())
        .await
        .unwrap();
    assert_eq!(observed.summary.posts, Some(2));
    assert!(observed.coverage.content);
    assert!(observed.comparisons.is_empty());
    assert!(observed.buckets.is_empty());
    let observed_content = app
        .statistics_reports
        .report(
            &actor,
            None,
            Query {
                view: Some("content".into()),
                comparison: Some("previous".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(observed_content.summary.posts, Some(2));
    assert_eq!(
        observed_content.comparisons[0].changes["posts"].state,
        "new"
    );
    assert!(observed_content.summary.registrations.is_none());
    // Real gaps still prevent comparisons and derived metrics.
    let gap = Uuid::new_v4();
    sqlx::query("INSERT INTO statistics_coverage(id,family,start_at,status,reason) VALUES($1,'content',date_trunc('month',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai','partial','test_failure')")
        .bind(gap).execute(&pool).await.unwrap();
    let incomplete = app
        .statistics_reports
        .report(
            &actor,
            None,
            Query {
                view: Some("content".into()),
                comparison: Some("previous".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(!incomplete.coverage.content);
    assert_eq!(incomplete.summary.posts, Some(2));
    assert_eq!(
        incomplete.comparisons[0].changes["posts"].state,
        "unavailable"
    );
    sqlx::query("DELETE FROM statistics_coverage WHERE id=$1")
        .bind(gap)
        .execute(&pool)
        .await
        .unwrap();
    let full = app
        .statistics_reports
        .report(&actor, None, Query::default())
        .await
        .unwrap();
    assert_eq!(full.summary.posts, Some(2));
    assert!(full.summary.participants.is_none());
    assert_eq!(full.summary.registrations, Some(1));
    assert!(full.buckets.is_empty());
    assert!(full.comparisons.is_empty());
    assert!(full.schools.is_empty());
    assert_eq!(full.view, "overview");
    let registration = app
        .statistics_reports
        .report(
            &actor,
            None,
            Query {
                view: Some("registration".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(registration.registration_groups["unassigned"], 1);
    assert!(registration.coverage.registration_assignment);
    assert!(registration.coverage.registration_base);
    assert!(registration.summary.posts.is_none());
    assert!(!registration.buckets.is_empty());
    assert!(full.summary.active_users.is_none());
    assert_eq!(
        full.coverage.activity_status,
        Some(ActivityStatus::Unverified)
    );
    sqlx::query("INSERT INTO statistics_activity_runs(id,started_at,sealed_at,heartbeat_at) VALUES($1,now(),now(),now())")
        .bind(run_id).execute(&pool).await.unwrap();
    let unverified = app
        .statistics_reports
        .report(&actor, None, activity_query())
        .await
        .unwrap();
    assert_eq!(unverified.summary.active_users, None);
    assert_eq!(
        unverified.coverage.activity_status,
        Some(ActivityStatus::Unverified)
    );
    sqlx::query("DELETE FROM statistics_activity_runs WHERE id=$1")
        .bind(run_id)
        .execute(&pool)
        .await
        .unwrap();
    let single = app
        .statistics_reports
        .report(&actor, Some(s), Query::default())
        .await
        .unwrap();
    assert_eq!(single.summary.posts, Some(1));
    assert_eq!(single.summary.registrations, Some(0));
    let school_user = app
        .managed_accounts
        .bootstrap(
            "statistics-school",
            "学校统计管理员",
            "test-password-at-least-12",
            false,
        )
        .await
        .unwrap();
    sqlx::query("INSERT INTO school_memberships(school_id,account_id,role) VALUES($1,$2,'admin')")
        .bind(s)
        .bind(school_user)
        .execute(&pool)
        .await
        .unwrap();
    let (school_token, school_actor) = IdentityRepository(app.pool.clone())
        .session(
            school_user,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    assert!(
        app.statistics_reports
            .report(&school_actor, None, Query::default())
            .await
            .is_err()
    );
    assert!(
        app.statistics_reports
            .report(&school_actor, Some(other), Query::default())
            .await
            .is_err()
    );
    let own = app
        .statistics_reports
        .report(
            &school_actor,
            Some(s),
            Query {
                view: Some("content".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(
        app.statistics_reports
            .snapshot(&school_actor, Some(s), single.id)
            .await
            .is_err()
    );
    let before: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT browse FROM posts WHERE id=$1),(SELECT count(*) FROM forum_outbox)",
    )
    .bind(p["id"].as_str().unwrap().parse::<Uuid>().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    let csv = linjian_api::statistics::north::local::csv(&own, "periods").unwrap();
    assert!(csv.starts_with(&[0xef, 0xbb, 0xbf]));
    assert!(!String::from_utf8(csv).unwrap().contains("统计正文"));
    app.community
        .post_commands
        .post(&actor, s, None, input())
        .await
        .unwrap();
    assert_eq!(
        app.statistics_reports
            .snapshot(&school_actor, Some(s), own.id)
            .await
            .unwrap()
            .summary
            .posts,
        Some(1)
    );
    let router = linjian_api::http::app_router(app.clone());
    for (token, path, expected) in [
        (
            &school_token,
            format!("/api/v1/schools/{other}/statistics"),
            StatusCode::FORBIDDEN,
        ),
        (
            &school_token,
            "/api/v1/platform/statistics".into(),
            StatusCode::FORBIDDEN,
        ),
        (
            &root_token,
            format!("/api/v1/schools/{s}/statistics"),
            StatusCode::OK,
        ),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri(path)
                    .header("cookie", format!("linjian_session={token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), expected);
        assert_eq!(response.headers()["cache-control"], "private, no-store");
    }
    sqlx::query("UPDATE school_memberships SET role='revoked' WHERE account_id=$1")
        .bind(school_user)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.statistics_reports
            .snapshot(&school_actor, Some(s), own.id)
            .await
            .is_err()
    );
    let after: i64 = sqlx::query_scalar("SELECT browse FROM posts WHERE id=$1")
        .bind(p["id"].as_str().unwrap().parse::<Uuid>().unwrap())
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(after, before.0);
    // Activity remains unavailable before deployment verification, then counts exact account sets.
    sqlx::query("INSERT INTO statistics_coverage VALUES($1,'activity','2020-01-01',NULL,'complete','test',now())").bind(Uuid::new_v4()).execute(&pool).await.unwrap();
    for id in [s, other] {
        sqlx::query("INSERT INTO statistics_activity_events(event_id,account_id,school_id,kind,occurred_at) VALUES($1,$2,$3,'post_create',now())").bind(Uuid::new_v4()).bind(user).bind(id).execute(&pool).await.unwrap();
    }
    let sealed: chrono::DateTime<chrono::Utc> = sqlx::query_scalar("INSERT INTO statistics_activity_runs VALUES($1,'2020-01-01',now(),now(),NULL,false) RETURNING sealed_at").bind(Uuid::new_v4()).fetch_one(&pool).await.unwrap();
    let later_user = linjian_api::miniapp_users::south::adapter::postgres::Repository(pool.clone())
        .register("statistics-app", "later-openid")
        .await
        .unwrap();
    sqlx::query("INSERT INTO statistics_activity_events(event_id,account_id,school_id,kind,occurred_at) VALUES($1,$2,$3,'feed_open',$4)").bind(Uuid::new_v4()).bind(later_user).bind(s).bind(sealed).execute(&pool).await.unwrap();
    let full = app
        .statistics_reports
        .report(
            &actor,
            None,
            Query {
                view: Some("schools".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(full.summary.active_users, Some(1));
    assert_eq!(full.summary.registered_participants, Some(1));
    assert_eq!(full.coverage.activity_until, Some(sealed));
    assert_eq!(full.coverage.activity_status, Some(ActivityStatus::Delayed));
    assert!(sealed < full.window.actual_end_at);
    assert_eq!(
        full.schools
            .iter()
            .map(|s| s.metrics.active_users.unwrap())
            .sum::<i64>(),
        2
    );
    let router = linjian_api::http::app_router(app.clone());
    sqlx::query("INSERT INTO schools(id,name,latitude,longitude) SELECT gen_random_uuid(),'分页学校' || n,23.1,113.3 FROM generate_series(1,98) AS n").execute(&pool).await.unwrap();
    let overview_response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/platform/statistics")
                .header("cookie", format!("linjian_session={root_token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(overview_response.status(), StatusCode::OK);
    let overview_bytes = axum::body::to_bytes(overview_response.into_body(), 8192)
        .await
        .unwrap();
    let overview: serde_json::Value = serde_json::from_slice(&overview_bytes).unwrap();
    assert_eq!(overview["data"]["attributes"]["school_count"], 100);
    assert_eq!(overview["data"]["attributes"]["buckets"], json!([]));
    assert_eq!(overview["data"]["attributes"]["comparisons"], json!([]));
    assert_eq!(overview["data"]["attributes"]["schools"], json!([]));
    assert_eq!(overview["data"]["attributes"]["school_ids"], json!([]));
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/platform/statistics?view=schools")
                .header("cookie", format!("linjian_session={root_token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(response.into_body(), 100_000)
        .await
        .unwrap();
    assert!(
        bytes.len() < 8192,
        "school snapshot metadata must stay small"
    );
    let document: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(document["data"]["attributes"]["schools"], json!([]));
    assert!(
        document["data"]["attributes"]["school_ids"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    let snapshot = document["data"]["id"].as_str().unwrap();
    let response = router.oneshot(Request::builder()
        .uri(format!("/api/v1/platform/statistics/snapshots/{snapshot}/schools?page=1&size=1&sort=posts"))
        .header("cookie", format!("linjian_session={root_token}"))
        .body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(response.into_body(), 100_000)
        .await
        .unwrap();
    let document: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(document["data"].as_array().unwrap().len(), 1);
    assert_eq!(document["meta"]["page"]["has_more"], true);
    sqlx::query("UPDATE statistics_snapshots SET expires_at=now()-interval '1 second' WHERE id=$1")
        .bind(full.id)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.statistics_reports
            .snapshot(&actor, None, full.id)
            .await
            .is_err()
    );

    // The real collector persists repeated event IDs once, and never browses content.
    sqlx::query("INSERT INTO school_memberships(school_id,account_id,role) VALUES($1,$2,'member')")
        .bind(s)
        .bind(user)
        .execute(&pool)
        .await
        .unwrap();
    let (_, mini_actor) = IdentityRepository(app.pool.clone())
        .session(user, SessionKind::Miniapp, None)
        .await
        .unwrap();
    phone_bindings_tests::verify_fixture_phone(&pool, user).await;
    let mut own_input = input();
    own_input.tags.clear();
    let own_post = app
        .community
        .post_commands
        .post(&mini_actor, s, None, own_input)
        .await
        .unwrap();
    let own_post_id = own_post["id"].as_str().unwrap().parse().unwrap();
    let v = linjian_api::statistics::domain::ActivityInput {
        event_id: Uuid::new_v4(),
        kind: "post_open".into(),
        school_id: s,
        post_id: Some(own_post_id),
    };
    app.statistics_activity
        .validate_activity(&mini_actor, &v)
        .await
        .unwrap();
    for _ in 0..2 {
        app.activity.event(
            &mini_actor,
            Some(s),
            "post_open",
            Some(v.event_id),
            Some(own_post_id),
        );
    }
    let worker = app.activity.clone();
    let worker_pool = pool.clone();
    let (worker_shutdown, worker_signal) = tokio::sync::watch::channel(false);
    let task = tokio::spawn(async move {
        worker
            .run(worker_pool, Default::default(), worker_signal)
            .await;
    });
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        loop {
            let n: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM statistics_activity_events WHERE event_id=$1",
            )
            .bind(v.event_id)
            .fetch_one(&pool)
            .await
            .unwrap();
            if n == 1 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap();
    let browse: i64 = sqlx::query_scalar("SELECT browse FROM posts WHERE id=$1")
        .bind(own_post_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(browse, 0);
    worker_shutdown.send(true).unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(10), task)
        .await
        .unwrap()
        .unwrap();

    // Overflow is durable as a failed interval; subsequent clean intervals recover.
    let since = chrono::Utc::now();
    let collector = linjian_api::statistics::south::adapter::recorder::Recorder::new(1);
    for _ in 0..2 {
        collector.event(&mini_actor, Some(s), "feed_open", None, None);
    }
    let collector_pool = pool.clone();
    let (shutdown, shutdown_signal) = tokio::sync::watch::channel(false);
    let running_collector = collector.clone();
    let recovery = tokio::spawn(async move {
        running_collector
            .run(collector_pool, Default::default(), shutdown_signal)
            .await;
    });
    tokio::time::timeout(std::time::Duration::from_secs(10),async{loop{let ready:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM statistics_activity_runs WHERE started_at>=$1 AND failed AND closed_at IS NOT NULL) AND EXISTS(SELECT 1 FROM statistics_activity_runs WHERE started_at>=$1 AND NOT failed)").bind(since).fetch_one(&pool).await.unwrap();if ready{break;}tokio::time::sleep(std::time::Duration::from_millis(25)).await;}}).await.unwrap();
    let final_event = Uuid::new_v4();
    collector.event(&mini_actor, Some(s), "feed_open", Some(final_event), None);
    shutdown.send(true).unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(10), recovery)
        .await
        .unwrap()
        .unwrap();
    let event_time: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT occurred_at FROM statistics_activity_events WHERE event_id=$1")
            .bind(final_event)
            .fetch_one(&pool)
            .await
            .expect("shutdown drained the pending event");
    let (start, sealed, closed, failed): (
        chrono::DateTime<chrono::Utc>,
        chrono::DateTime<chrono::Utc>,
        Option<chrono::DateTime<chrono::Utc>>,
        bool,
    ) = sqlx::query_as("SELECT started_at,sealed_at,closed_at,failed FROM statistics_activity_runs WHERE started_at >= $1 ORDER BY started_at DESC LIMIT 1").bind(since).fetch_one(&pool).await.unwrap();
    assert!(!failed);
    assert_eq!(closed, Some(sealed));
    assert!(
        start <= event_time && event_time < sealed,
        "{start} <= {event_time} < {sealed}"
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn registration_captures_time_and_school_without_following_later_binding_changes() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("statistics_upgrade_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let s = Uuid::new_v4();
    let u = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO schools(id,name,latitude,longitude) VALUES($1,'历史注册归属校',23.1,113.3)",
    )
    .bind(s)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO accounts(id,username,display_name,bound_school_id) VALUES($1,'historical-user','历史用户',$2)").bind(u).bind(s).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO miniapp_users(account_id,nickname,created_at) VALUES($1,'历史昵称','2024-02-29T00:00:00Z')").bind(u).execute(&pool).await.unwrap();
    let (assignment,school,time):(String,Option<Uuid>,chrono::DateTime<chrono::Utc>)=sqlx::query_as("SELECT school_assignment,registration_school_id,registered_at FROM statistics_registrations WHERE account_id=$1").bind(u).fetch_one(&pool).await.unwrap();
    assert_eq!(assignment, "known_school");
    assert_eq!(school, Some(s));
    assert_eq!(
        time,
        "2024-02-29T00:00:00Z"
            .parse::<chrono::DateTime<chrono::Utc>>()
            .unwrap()
    );
    sqlx::query("UPDATE accounts SET bound_school_id=NULL WHERE id=$1")
        .bind(u)
        .execute(&pool)
        .await
        .unwrap();
    let count:i64=sqlx::query_scalar("SELECT count(*) FROM statistics_registrations WHERE account_id=$1 AND school_assignment='known_school'").bind(u).fetch_one(&pool).await.unwrap();
    assert_eq!(count, 1);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
