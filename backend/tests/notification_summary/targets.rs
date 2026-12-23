use crate::{
    Body, PgPool, Request, SchoolFixtures, ServiceExt, StatusCode, Uuid, Value, approve_post,
    bootstrap, database, isolated, json, phone_bindings_tests, to_bytes,
};
use linjian_api::business::{Error, Page, SessionKind};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn notification_targets_resolve_comments_and_enforce_post_read_scope() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let name = format!("forum_notification_targets_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &name).await;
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
            "通知统计校",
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
            "通知隔离校",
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
    let user = app
        .managed_accounts
        .bootstrap("reader", "成员", "test-password-at-least-12", false)
        .await
        .unwrap();
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'通知成员') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile ON CONFLICT DO NOTHING")
        .bind(user)
        .execute(&pool)
        .await
        .unwrap();
    app.grant(&actor, school, user, "member").await.unwrap();
    let (token, member) = IdentityRepository(app.pool.clone())
        .session(user, SessionKind::Miniapp, None)
        .await
        .unwrap();
    phone_bindings_tests::verify_fixture_phone(&pool, user).await;
    let post = Uuid::new_v4();
    let foreign_post = Uuid::new_v4();
    for (id, scope) in [(post, school), (foreign_post, other)] {
        sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content) VALUES('web',$1,$2,$3,'通知目标','正文')")
            .bind(id).bind(scope).bind(root).execute(&pool).await.unwrap();
        approve_post(&pool, &actor, id).await;
    }
    // Both production notification writers keep the comment ID; the list resolves its parent.
    for mode in ["auto", "manual"] {
        let profile = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
            .school_detail(&actor, school)
            .await
            .unwrap();
        app.schools
            .update(
                &actor,
                school,
                json!({"revision":profile.revision,"config":{"comment_audit_mode":mode}}),
            )
            .await
            .unwrap();
        let comment = app
            .community
            .comments
            .comment(
                &member,
                school,
                post,
                serde_json::from_value(json!({"content":"通知来源验证"})).unwrap(),
            )
            .await
            .unwrap();
        let id: Uuid = comment["id"].as_str().unwrap().parse().unwrap();
        if mode == "manual" {
            let pending = app
                .community
                .notifications
                .notifications(&actor, school, Page::default())
                .await
                .unwrap();
            assert!(
                !pending
                    .iter()
                    .any(|row| row["kind"] == "comment" && row["object_id"] == json!(id))
            );
            app.community.reviews.moderate(&actor, school, id,
                serde_json::from_value(json!({"revision":comment["revision"],"decision":"approved","reason":"验证评论通知"})).unwrap(), true).await.unwrap();
        }
        let notices = app
            .community
            .notifications
            .notifications(&actor, school, Page::default())
            .await
            .unwrap();
        assert!(notices.iter().any(|row| row["kind"] == "comment"
            && row["object_id"] == json!(id)
            && row["target_post_id"] == json!(post)));
    }
    let comment = Uuid::new_v4();
    let foreign_comment = Uuid::new_v4();
    for (id, scope, parent) in [
        (comment, school, post),
        (foreign_comment, other, foreign_post),
    ] {
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status) VALUES($1,$2,$3,$4,'通知评论','approved')")
            .bind(id).bind(scope).bind(parent).bind(root).execute(&pool).await.unwrap();
    }
    // Deliberately malformed historic objects must never turn into cross-school targets.
    let mut notice_ids = Vec::new();
    for (kind, object) in [
        ("like", Some(post)),
        ("comment", Some(comment)),
        ("like", Some(foreign_post)),
        ("comment", Some(post)),
        ("follow", Some(post)),
        ("moderation", Some(post)),
        ("future", Some(post)),
        ("like", None),
        ("comment", Some(foreign_comment)),
    ] {
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO notifications(id,school_id,account_id,kind,object_id) VALUES($1,$2,$3,$4,$5)")
            .bind(id).bind(school).bind(user).bind(kind).bind(object).execute(&pool).await.unwrap();
        notice_ids.push(id);
    }
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    let rows = app
        .community
        .notifications
        .notifications(&member, school, Page::default())
        .await
        .unwrap();
    let target = |id: Uuid| {
        rows.iter().find(|row| row["id"] == json!(id)).unwrap()["target_post_id"].clone()
    };
    assert_eq!(target(notice_ids[0]), json!(post));
    assert_eq!(target(notice_ids[1]), json!(post));
    assert_ne!(comment, post);
    for id in &notice_ids[2..8] {
        assert!(target(*id).is_null());
    }
    assert!(!rows.iter().any(|row| row["id"] == json!(notice_ids[8])));
    // The verified commenter also receives the manual moderation result.
    assert_eq!(rows.len(), 9);
    assert_eq!(
        app.community
            .notifications
            .notification_summary(&member, school)
            .await
            .unwrap()
            .unread_count,
        9
    );

    // HTTP serialization must preserve a comment ID distinct from the shared post target.
    let router = linjian_api::http::app_router(app.clone());
    let response = router
        .oneshot(
            Request::builder()
                .uri(format!(
                    "/api/v1/schools/{school}/notifications?kind=comment"
                ))
                .header("Authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let document: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 100_000).await.unwrap()).unwrap();
    let item = document["data"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == json!(notice_ids[1]))
        .unwrap();
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../api-contract/fixtures/notifications-comment.json"
    ))
    .unwrap();
    let mut expected = fixture["data"][0].clone();
    expected["id"] = item["id"].clone();
    for key in [
        "school_id",
        "account_id",
        "object_id",
        "target_post_id",
        "target_comment_id",
        "created_at",
    ] {
        expected["attributes"][key] = item["attributes"][key].clone();
    }
    assert_eq!(*item, expected);
    assert_eq!(item["attributes"]["object_id"], json!(comment));
    assert_eq!(item["attributes"]["target_post_id"], json!(post));

    app.community
        .notifications
        .read(&member, school, notice_ids[0])
        .await
        .unwrap();
    app.community
        .notifications
        .read(&member, school, notice_ids[0])
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        outbox
    );

    // A hidden post remains readable to its author and managers, not to an ordinary recipient.
    sqlx::query("UPDATE posts SET visibility='hidden' WHERE id=$1")
        .bind(post)
        .execute(&pool)
        .await
        .unwrap();
    let rows = app
        .community
        .notifications
        .notifications(&member, school, Page::default())
        .await
        .unwrap();
    assert!(
        rows.iter()
            .find(|row| row["id"] == json!(notice_ids[0]))
            .unwrap()["target_post_id"]
            .is_null()
    );
    assert!(rows.iter().all(|row| row["id"] != json!(notice_ids[1])));
    for owner in [root, user] {
        sqlx::query("INSERT INTO notifications(id,school_id,account_id,kind,object_id) VALUES($1,$2,$3,'like',$4)")
            .bind(Uuid::new_v4()).bind(school).bind(owner).bind(post).execute(&pool).await.unwrap();
    }
    let manager_rows = app
        .community
        .notifications
        .notifications(&actor, school, Page::default())
        .await
        .unwrap();
    assert!(
        manager_rows
            .iter()
            .any(|row| row["target_post_id"] == json!(post))
    );
    let own_post = Uuid::new_v4();
    sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content,visibility) VALUES('web',$1,$2,$3,'本人待审核帖子','正文','hidden')")
        .bind(own_post).bind(school).bind(user).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO notifications(id,school_id,account_id,kind,object_id) VALUES($1,$2,$3,'like',$4)")
        .bind(Uuid::new_v4()).bind(school).bind(user).bind(own_post)
        .execute(&pool)
        .await
        .unwrap();
    let owner_rows = app
        .community
        .notifications
        .notifications(&member, school, Page::default())
        .await
        .unwrap();
    assert!(
        owner_rows
            .iter()
            .any(|row| row["target_post_id"] == json!(own_post))
    );
    sqlx::query("UPDATE posts SET visibility='deleted' WHERE id=ANY($1)")
        .bind(vec![post, own_post])
        .execute(&pool)
        .await
        .unwrap();
    for reader in [&member, &actor] {
        let rows = app
            .community
            .notifications
            .notifications(reader, school, Page::default())
            .await
            .unwrap();
        assert!(rows.iter().all(|row| row["target_post_id"].is_null()));
    }
    assert!(matches!(
        app.community
            .notifications
            .notifications(&member, other, Page::default())
            .await,
        Err(Error::Forbidden)
    ));
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
