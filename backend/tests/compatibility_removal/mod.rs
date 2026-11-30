use super::*;
use linjian_api::business::{Error, SessionKind};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn author_deletion_is_versioned_scoped_and_has_no_compatibility_routes() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_current_protocol_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .identity
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, manager) = app
        .identity
        .0
        .session(
            root,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(&manager, "作者删除学校", 0.0, 0.0)
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let other: Uuid = app
        .schools
        .create(&manager, "另一学校", 0.0, 0.0)
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let mut members = Vec::new();
    for username in ["author", "peer"] {
        let account = app
            .identity
            .bootstrap(username, username, "test-password-at-least-12", false)
            .await
            .unwrap();
        sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,$2) RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile")
            .bind(account).bind(username).execute(&pool).await.unwrap();
        app.schools
            .grant(&manager, school, account, "member")
            .await
            .unwrap();
        phone_bindings_tests::verify_fixture_phone(&pool, account).await;
        members.push(
            app.identity
                .0
                .session(account, SessionKind::Miniapp, None)
                .await
                .unwrap(),
        );
    }
    let (token, author) = &members[0];
    let (_, peer) = &members[1];
    let post = app
        .community
        .post(
            author,
            school,
            None,
            serde_json::from_value(json!({"title":"作者帖子","content":"删除正文"})).unwrap(),
        )
        .await
        .unwrap();
    let post_id: Uuid = post["id"].as_str().unwrap().parse().unwrap();
    let revision = post["revision"].as_i64().unwrap();
    assert!(matches!(
        app.community
            .delete_post(peer, school, post_id, revision)
            .await,
        Err(Error::Forbidden)
    ));
    assert!(
        app.community
            .delete_post(author, other, post_id, revision)
            .await
            .is_err()
    );
    assert!(matches!(
        app.community
            .delete_post(author, school, post_id, revision + 1)
            .await,
        Err(Error::Conflict)
    ));
    assert!(matches!(
        app.community
            .delete_post(&manager, school, post_id, revision)
            .await,
        Err(Error::Forbidden)
    ));
    let router = linjian_api::http::app_router(app.clone());
    for value in [
        None,
        Some("1"),
        Some("\"0\""),
        Some("W/\"1\""),
        Some("\"1\", \"2\""),
    ] {
        let mut request = Request::builder()
            .method("DELETE")
            .uri(format!("/api/v1/schools/{school}/posts/{post_id}"))
            .header("Authorization", format!("Bearer {token}"));
        if let Some(value) = value {
            request = request.header("If-Match", value);
        }
        let response = router
            .clone()
            .oneshot(request.body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }
    for (method, path) in [
        ("GET", "/api/legacy/media/removed".to_owned()),
        (
            "PUT",
            format!("/api/v1/schools/{school}/posts/{post_id}/visibility"),
        ),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header("Authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
    let response = router.clone().oneshot(Request::builder().method("POST").uri(format!("/api/v1/schools/{school}/cases"))
        .header("Authorization", format!("Bearer {token}")).header("Content-Type", "application/vnd.api+json")
        .body(Body::from(json!({"data":{"type":"cases","attributes":{"kind":"feedback","content":"旧反馈"}}}).to_string())).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
    let response = router
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri(format!("/api/v1/schools/{school}/posts/{post_id}"))
                .header("Authorization", format!("Bearer {token}"))
                .header("If-Match", format!("\"{revision}\""))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let document: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 4096).await.unwrap()).unwrap();
    assert!(document["data"].is_null());
    let deleted: (String, bool, i64) =
        sqlx::query_as("SELECT visibility,is_top,revision FROM posts WHERE id=$1")
            .bind(post_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(deleted, ("deleted".to_owned(), false, revision + 1));
    let audits: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_events WHERE object_id=$1 AND action='post.delete' AND actor_id=$2").bind(post_id).bind(author.id).fetch_one(&pool).await.unwrap();
    assert_eq!(audits, 1);
    assert!(sqlx::query("INSERT INTO posts(id,school_id,author_id,title,content,created_via) VALUES($1,$2,$3,'无效来源','正文','legacy')").bind(Uuid::now_v7()).bind(school).bind(author.id).execute(&pool).await.is_err());
    assert!(sqlx::query("INSERT INTO cases(id,school_id,account_id,kind,content) VALUES($1,$2,$3,'feedback','无类型反馈')").bind(Uuid::now_v7()).bind(school).bind(author.id).execute(&pool).await.is_err());
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
