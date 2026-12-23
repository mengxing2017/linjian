use crate::{
    Body, PgPool, Request, SchoolFixtures, ServiceExt, StatusCode, Uuid, Value, bootstrap,
    database, isolated, json, to_bytes,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    audit::south::adapter::postgres::record,
    business::{Page, SessionKind},
};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn audit_queries_preserve_platform_scope_pagination_and_atomic_writes() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let name = format!("forum_audit_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &name).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (token, actor) = IdentityRepository(app.pool.clone())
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
            "审计学校",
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
            "审计隔离校",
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

    for scope in [school, school, school, other] {
        let mut transaction = pool.begin().await.unwrap();
        record(
            &mut transaction,
            &actor,
            scope,
            "audit.fixture",
            Uuid::new_v4(),
            json!({}),
        )
        .await
        .unwrap();
        transaction.commit().await.unwrap();
    }
    let mut transaction = pool.begin().await.unwrap();
    record(
        &mut transaction,
        &actor,
        school,
        "audit.rolled_back",
        root,
        json!({}),
    )
    .await
    .unwrap();
    transaction.rollback().await.unwrap();
    let rolled_back: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_events WHERE action='audit.rolled_back'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(rolled_back, 0);

    let page = Page {
        page: Some(1),
        page_size: Some(2),
        ..Default::default()
    };
    let rows = app.audit.list(&actor, school, &page).await.unwrap();
    assert_eq!(rows.len(), 3);
    assert!(
        rows.iter()
            .all(|event| event["school_id"] == school.to_string())
    );
    assert!(
        rows.windows(2)
            .all(|events| events[0]["created_at"].as_str() >= events[1]["created_at"].as_str())
    );
    let outbox_before: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    let router = linjian_api::http::app_router(app.clone());
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/schools/{school}/audit?page%5Bsize%5D=2"))
                .header("cookie", format!("linjian_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let document: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 64_000).await.unwrap()).unwrap();
    let events = document["data"].as_array().unwrap();
    assert_eq!(events.len(), 2);
    assert!(events.iter().all(|event| event["type"] == "audit-events"
        && event["attributes"]["school_id"] == school.to_string()));

    for role in ["admin", "operator"] {
        let user = app
            .managed_accounts
            .bootstrap(role, role, "test-password-at-least-12", false)
            .await
            .unwrap();
        app.grant(&actor, school, user, role).await.unwrap();
        let (token, _) = IdentityRepository(app.pool.clone())
            .session(
                user,
                SessionKind::AdminBrowser,
                Some("http://localhost:5173"),
            )
            .await
            .unwrap();
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/schools/{school}/audit"))
                    .header("cookie", format!("linjian_session={token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }
    let outbox_after: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(outbox_before, outbox_after);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
