use crate::{SchoolFixtures, isolated, phone_bindings_tests};
use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    bootstrap,
    business::{Error, SessionKind},
    database,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn author_deletion_is_versioned_scoped_and_audited() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("post_deletion_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, manager) = IdentityRepository(app.pool.clone())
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
            &manager,
            "作者删除学校",
            0.0,
            0.0,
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
            &manager,
            "另一学校",
            0.0,
            0.0,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let mut members = Vec::new();
    for username in ["author", "peer"] {
        let account = app
            .managed_accounts
            .bootstrap(username, username, "test-password-at-least-12", false)
            .await
            .unwrap();
        sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,$2) RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile")
            .bind(account).bind(username).execute(&pool).await.unwrap();
        app.grant(&manager, school, account, "member")
            .await
            .unwrap();
        phone_bindings_tests::verify_fixture_phone(&pool, account).await;
        members.push(
            IdentityRepository(app.pool.clone())
                .session(account, SessionKind::Miniapp, None)
                .await
                .unwrap(),
        );
    }
    let (token, author) = &members[0];
    let (_, peer) = &members[1];
    let post = app
        .community
        .post_commands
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
    let root_comment = Uuid::new_v4();
    let reply = Uuid::new_v4();
    for (id, parent, audit, hidden, deleted) in [
        (root_comment, None, "approved", "visible", false),
        (reply, Some(root_comment), "pending", "visible", false),
        (Uuid::new_v4(), Some(reply), "rejected", "hidden", false),
        (Uuid::new_v4(), None, "approved", "visible", true),
    ] {
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,parent_id,content,audit_status,visibility,deleted) VALUES($1,$2,$3,$4,$5,'关联评论',$6,$7,$8)")
            .bind(id).bind(school).bind(post_id).bind(peer.id).bind(parent).bind(audit).bind(hidden).bind(deleted).execute(&pool).await.unwrap();
    }
    sqlx::query("INSERT INTO post_reactions VALUES($1,$2,$3,'like'),($1,$2,$3,'collect')")
        .bind(school)
        .bind(post_id)
        .bind(peer.id)
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        app.community
            .post_commands
            .delete_post(peer, school, post_id, revision)
            .await,
        Err(Error::Forbidden)
    ));
    assert!(
        app.community
            .post_commands
            .delete_post(author, other, post_id, revision)
            .await
            .is_err()
    );
    assert!(matches!(
        app.community
            .post_commands
            .delete_post(author, school, post_id, revision + 1)
            .await,
        Err(Error::Conflict)
    ));
    assert!(matches!(
        app.community
            .post_commands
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
    let rows: Vec<(bool, i64)> =
        sqlx::query_as("SELECT deleted,revision FROM comments WHERE post_id=$1 ORDER BY revision")
            .bind(post_id)
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(rows, vec![(true, 1), (true, 2), (true, 2), (true, 2)]);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM post_reactions WHERE post_id=$1")
            .bind(post_id)
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    assert!(
        app.community
            .comments
            .comments(&manager, school, Some(post_id), Default::default())
            .await
            .unwrap()
            .is_empty()
    );
    assert!(matches!(
        app.community
            .comments
            .comment_visibility(
                &manager,
                school,
                reply,
                serde_json::from_value(json!({"revision":2,"visibility":"visible"})).unwrap()
            )
            .await,
        Err(Error::NotFound)
    ));
    assert!(matches!(
        app.community
            .reviews
            .moderate(
                &manager,
                school,
                reply,
                serde_json::from_value(
                    json!({"revision":2,"decision":"approved","reason":"无效审核"})
                )
                .unwrap(),
                true
            )
            .await,
        Err(Error::NotFound)
    ));
    for kind in ["like", "collect"] {
        for _ in 0..2 {
            app.community
                .interaction
                .react(peer, school, post_id, kind, false)
                .await
                .unwrap();
        }
        assert!(matches!(
            app.community
                .interaction
                .react(peer, school, post_id, kind, true)
                .await,
            Err(Error::NotFound)
        ));
    }
    // The same cascade is shared by the management deletion entry point.
    let managed = app
        .community
        .post_commands
        .post(
            author,
            school,
            None,
            serde_json::from_value(json!({"title":"","content":"后台删除正文"})).unwrap(),
        )
        .await
        .unwrap();
    let managed_id: Uuid = managed["id"].as_str().unwrap().parse().unwrap();
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content) VALUES($1,$2,$3,$4,'后台关联评论')")
        .bind(Uuid::new_v4()).bind(school).bind(managed_id).bind(peer.id).execute(&pool).await.unwrap();
    app.community
        .post_management
        .management_delete(
            &manager,
            school,
            managed_id,
            managed["revision"].as_i64().unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM comments WHERE post_id=$1 AND NOT deleted"
        )
        .bind(managed_id)
        .fetch_one(&pool)
        .await
        .unwrap(),
        0
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
