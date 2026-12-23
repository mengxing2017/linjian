use crate::{
    Body, PgPool, Request, SchoolFixtures, ServiceExt, StatusCode, Uuid, Value, bootstrap,
    database, isolated, to_bytes,
};
use linjian_api::business::{Error, SessionKind};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn follows_search_covers_all_people_literals_and_school_account_boundaries() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_follow_search_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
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
            "搜索测试校",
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
            "另一学校",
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
    let reader = app
        .managed_accounts
        .bootstrap("reader", "读者", "test-password-at-least-12", false)
        .await
        .unwrap();
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'搜索读者') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile ON CONFLICT DO NOTHING")
        .bind(reader)
        .execute(&pool)
        .await
        .unwrap();
    app.grant(&actor, school, reader, "member").await.unwrap();
    let (token, member) = IdentityRepository(app.pool.clone())
        .session(reader, SessionKind::Miniapp, None)
        .await
        .unwrap();
    let target = app
        .managed_accounts
        .bootstrap(
            "target",
            "Fallback ABC%_.*😀",
            "test-password-at-least-12",
            false,
        )
        .await
        .unwrap();
    let hidden = app
        .managed_accounts
        .bootstrap(
            "unfollowed",
            "Fallback ABC%_.*😀",
            "test-password-at-least-12",
            false,
        )
        .await
        .unwrap();
    // A large collection proves that search is not limited to a previously loaded page.
    for number in 0..35 {
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO accounts(id,username,display_name) VALUES($1,$1::text,$2)")
            .bind(id)
            .bind(format!("全量作者 {number}"))
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO follows(school_id,follower_id,target_id) VALUES($1,$2,$3)")
            .bind(school)
            .bind(reader)
            .bind(id)
            .execute(&pool)
            .await
            .unwrap();
    }
    sqlx::query("INSERT INTO follows(school_id,follower_id,target_id) VALUES($1,$2,$3),($4,$2,$5),($1,$3,$5)")
        .bind(school).bind(reader).bind(target).bind(other).bind(hidden).execute(&pool).await.unwrap();
    for query in ["abc", "%", "_", ".*", "😀", "  Fallback  "] {
        let rows = app
            .community
            .interaction
            .follows(&member, school, Some(query))
            .await
            .unwrap();
        assert_eq!(rows.len(), 1, "{query}");
        assert_eq!(rows[0]["id"], target.to_string());
    }
    assert_eq!(
        app.community
            .interaction
            .follows(&member, school, Some("全量作者"))
            .await
            .unwrap()
            .len(),
        35
    );
    assert_eq!(
        app.community
            .interaction
            .follows(&member, school, None)
            .await
            .unwrap()
            .len(),
        36
    );
    assert_eq!(
        app.community
            .interaction
            .follows(&member, school, Some(" "))
            .await
            .unwrap()
            .len(),
        36
    );
    assert!(
        app.community
            .interaction
            .follows(&member, school, Some("不存在"))
            .await
            .unwrap()
            .is_empty()
    );
    assert!(
        app.community
            .interaction
            .follows(&member, other, None)
            .await
            .is_err()
    );
    assert!(
        app.community
            .interaction
            .follows(&member, school, Some(&"字".repeat(101)))
            .await
            .is_err()
    );
    sqlx::query("INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'昵称作者')")
        .bind(target)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.community
            .interaction
            .follows(&member, school, Some("Fallback"))
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        app.community
            .interaction
            .follows(&member, school, Some("昵称"))
            .await
            .unwrap()
            .len(),
        1
    );
    let router = linjian_api::http::app_router(app.clone());
    let response = router
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/schools/{school}/follows?search=ABC"))
                .header("authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap()).unwrap();
    assert_eq!(body["data"], serde_json::json!([]));
    sqlx::query("UPDATE accounts SET lifecycle_state='cancelled' WHERE id=$1")
        .bind(target)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.community
            .interaction
            .follows(&member, school, Some("昵称"))
            .await
            .unwrap()
            .is_empty()
    );
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        app.community
            .interaction
            .follows(&member, school, None)
            .await,
        Err(Error::SchoolUnavailable)
    ));
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
