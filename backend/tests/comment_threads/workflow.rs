use crate::{
    Body, PgPool, Request, SchoolFixtures, ServiceExt, StatusCode, Uuid, Value, approve_post,
    bootstrap, database, isolated, json, phone_bindings_tests, to_bytes,
};
use linjian_api::business::{Page, SessionKind};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn threads_preserve_direct_parents_privacy_late_page_context_and_notification_recipients() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let name = format!("forum_comment_threads_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &name).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let owner = app
        .managed_accounts
        .bootstrap("owner", "帖子作者", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, actor) = IdentityRepository(app.pool.clone())
        .session(
            owner,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &actor,
            "评论线程校",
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
            "隔离校",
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
    let mut users = Vec::new();
    for login in ["parent", "reply", "viewer"] {
        let user = app
            .managed_accounts
            .bootstrap(login, login, "test-password-at-least-12", false)
            .await
            .unwrap();
        sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,$2) RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile")
            .bind(user).bind(login).execute(&pool).await.unwrap();
        app.grant(&actor, school, user, "member").await.unwrap();
        phone_bindings_tests::verify_fixture_phone(&pool, user).await;
        let (token, member) = IdentityRepository(app.pool.clone())
            .session(user, SessionKind::Miniapp, None)
            .await
            .unwrap();
        users.push((user, member, token));
    }
    let post: Uuid = app
        .community
        .post_commands
        .post(
            &actor,
            school,
            None,
            serde_json::from_value(
                json!({"title":"线程","content":"正文","image_asset_ids":[],"tags":[]}),
            )
            .unwrap(),
        )
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    approve_post(&pool, &actor, post).await;
    let root = Uuid::new_v4();
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status,created_at) VALUES($1,$2,$3,$4,$5,'approved','2026-11-01')")
        .bind(root).bind(school).bind(post).bind(users[0].0).bind(format!("父评论\n{}","😀".repeat(90))).execute(&pool).await.unwrap();
    sqlx::query(
        "UPDATE schools SET config=config||'{\"comment_audit_mode\":\"auto\"}'::jsonb WHERE id=$1",
    )
    .bind(school)
    .execute(&pool)
    .await
    .unwrap();
    let reply = app
        .community
        .comments
        .comment(
            &users[1].1,
            school,
            post,
            serde_json::from_value(json!({"content":"直接回复","parent_id":root})).unwrap(),
        )
        .await
        .unwrap();
    let reply_id: Uuid = reply["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(reply["root_id"], root.to_string());
    assert_eq!(reply["reply_context"]["id"], root.to_string());
    assert_eq!(
        reply["reply_context"]["excerpt"]
            .as_str()
            .unwrap()
            .chars()
            .count(),
        80
    );
    assert_eq!(reply["author_name"], "reply");
    let recipients:Vec<Uuid>=sqlx::query_scalar("SELECT account_id FROM notifications WHERE kind='comment' AND object_id=$1 ORDER BY account_id").bind(reply_id).fetch_all(&pool).await.unwrap();
    assert_eq!(recipients.len(), 2);
    assert!(recipients.contains(&owner) && recipients.contains(&users[0].0));
    assert!(!recipients.contains(&users[1].0));
    sqlx::query("SELECT linjian_comment_notifications($1)")
        .bind(reply_id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM notifications WHERE kind='comment' AND object_id=$1"
        )
        .bind(reply_id)
        .fetch_one(&pool)
        .await
        .unwrap(),
        2
    );
    sqlx::query("UPDATE comments SET created_at='2026-11-01 00:00:01' WHERE id=$1")
        .bind(reply_id)
        .execute(&pool)
        .await
        .unwrap();
    // Many descendants in one flat visual level, with a target beyond the first page.
    let mut last = reply_id;
    for n in 0..35 {
        last = Uuid::now_v7();
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,parent_id,content,audit_status,created_at) VALUES($1,$2,$3,$4,$5,$6,'approved','2026-11-02'::timestamptz+$7*interval '1 second')")
            .bind(last).bind(school).bind(post).bind(users[2].0).bind(reply_id).bind(format!("后代{n}")).bind(n as f64).execute(&pool).await.unwrap();
    }
    let context = app
        .community
        .comments
        .comment_context(&users[2].1, school, post, last)
        .await
        .unwrap();
    assert_eq!(context["root_id"], root.to_string());
    assert_eq!(context["page"]["number"], 2);
    assert!(
        context["replies"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["id"] == last.to_string())
    );
    assert_eq!(
        context["replies"][0]["reply_context"]["id"],
        reply_id.to_string()
    );
    let threads = app
        .community
        .comments
        .comment_threads(&users[2].1, school, post, Page::default())
        .await
        .unwrap();
    assert_eq!(threads.len(), 1);
    assert_eq!(threads[0]["reply_count"], 36);
    assert_eq!(threads[0]["replies"].as_array().unwrap().len(), 2);
    assert_eq!(threads[0]["root"]["can_like"], true);
    let rival = Uuid::new_v4();
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status) VALUES($1,$2,$3,$4,'较新讨论','approved')")
        .bind(rival).bind(school).bind(post).bind(users[2].0).execute(&pool).await.unwrap();
    let (first, repeated) = tokio::join!(
        app.community
            .comments
            .set_comment_like(&users[2].1, school, rival, true),
        app.community
            .comments
            .set_comment_like(&users[2].1, school, rival, true)
    );
    assert_eq!(first.unwrap().like_count, 1);
    assert_eq!(repeated.unwrap().like_count, 1);
    let first_page = app
        .community
        .comments
        .comment_threads(
            &users[2].1,
            school,
            post,
            Page {
                page_size: Some(1),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(first_page[0]["id"], root.to_string());
    assert_eq!(first_page[1]["id"], rival.to_string());
    assert_eq!(first_page[1]["root"]["liked"], true);
    let state = app
        .community
        .comments
        .set_comment_like(&users[2].1, school, rival, false)
        .await
        .unwrap();
    assert!(!state.liked);
    assert_eq!(state.like_count, 0);
    assert!(
        app.community
            .comments
            .set_comment_like(&actor, other, rival, true)
            .await
            .is_err()
    );
    sqlx::query("UPDATE comments SET deleted=true WHERE id=$1")
        .bind(rival)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.community
            .comments
            .comment_context(&users[2].1, other, post, last)
            .await
            .is_err()
    );
    assert!(
        app.community
            .comments
            .comment_replies(&users[2].1, other, root, Page::default())
            .await
            .is_err()
    );
    let notices = app
        .community
        .notifications
        .notifications(&users[0].1, school, Page::default())
        .await
        .unwrap();
    assert!(
        notices
            .iter()
            .any(|n| n["target_post_id"] == post.to_string()
                && n["target_comment_id"] == reply_id.to_string())
    );
    // HTTP contracts use the shared JSON:API fixture keys consumed by TypeScript.
    let router = linjian_api::http::app_router(app.clone());
    for (path, fixture, kind, expected_id) in [
        (
            format!("/api/v1/schools/{school}/posts/{post}/comment-threads"),
            include_str!("../../../api-contract/fixtures/comment-threads.json"),
            "comment-threads",
            root,
        ),
        (
            format!("/api/v1/schools/{school}/comment-threads/{root}/replies"),
            include_str!("../../../api-contract/fixtures/comment-replies.json"),
            "comments",
            last,
        ),
        (
            format!("/api/v1/schools/{school}/posts/{post}/comments/{last}/context"),
            include_str!("../../../api-contract/fixtures/comment-context.json"),
            "comment-contexts",
            last,
        ),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri(&path)
                    .header("Authorization", format!("Bearer {}", users[2].2))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        assert_eq!(
            response.headers()["content-type"],
            "application/vnd.api+json"
        );
        let body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();
        let fixture: Value = serde_json::from_str(fixture).unwrap();
        let resource = if body["data"].is_array() {
            &body["data"][0]
        } else {
            &body["data"]
        };
        let sample = if fixture["data"].is_array() {
            &fixture["data"][0]
        } else {
            &fixture["data"]
        };
        assert_eq!(resource["type"], kind);
        for key in sample["attributes"].as_object().unwrap().keys() {
            assert!(
                resource["attributes"].get(key).is_some(),
                "missing {key} in {path}"
            );
        }
        if kind == "comment-contexts" {
            assert_eq!(resource["id"], expected_id.to_string());
            assert_eq!(resource["attributes"]["page"]["number"], 2);
        } else {
            assert_eq!(body["meta"]["page"]["number"], 1);
        }
    }
    for (path, token, status) in [
        (
            format!("/api/v1/schools/{school}/posts/{post}/comment-threads"),
            None,
            StatusCode::UNAUTHORIZED,
        ),
        (
            format!("/api/v1/schools/{other}/posts/{post}/comments/{last}/context"),
            Some(&users[2].2),
            StatusCode::FORBIDDEN,
        ),
    ] {
        let mut request = Request::builder().uri(path);
        if let Some(token) = token {
            request = request.header("Authorization", format!("Bearer {token}"));
        }
        let response = router
            .clone()
            .oneshot(request.body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), status);
    }
    // Manual approval takes exactly the same recipient path, including exclusion/dedup.
    sqlx::query("UPDATE schools SET config=config||'{\"comment_audit_mode\":\"manual\"}'::jsonb WHERE id=$1").bind(school).execute(&pool).await.unwrap();
    let pending = app
        .community
        .comments
        .comment(
            &users[2].1,
            school,
            post,
            serde_json::from_value(json!({"content":"待审回复","parent_id":reply_id})).unwrap(),
        )
        .await
        .unwrap();
    let pending_id: Uuid = pending["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM notifications WHERE kind='comment' AND object_id=$1"
        )
        .bind(pending_id)
        .fetch_one(&pool)
        .await
        .unwrap(),
        0
    );
    assert_eq!(
        app.community
            .comments
            .comment_threads(&users[1].1, school, post, Page::default())
            .await
            .unwrap()[0]["reply_count"],
        36
    );
    app.community
        .reviews
        .moderate(
            &actor,
            school,
            pending_id,
            serde_json::from_value(
                json!({"revision":pending["revision"],"decision":"approved","reason":"通过"}),
            )
            .unwrap(),
            true,
        )
        .await
        .unwrap();
    let manual: Vec<Uuid> = sqlx::query_scalar(
        "SELECT account_id FROM notifications WHERE kind='comment' AND object_id=$1",
    )
    .bind(pending_id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(manual.len(), 2);
    assert!(manual.contains(&owner) && manual.contains(&users[1].0));
    // A deleted root remains a placeholder; direct quotes become unavailable without losing children.
    sqlx::query("UPDATE comments SET deleted=true WHERE id=$1")
        .bind(root)
        .execute(&pool)
        .await
        .unwrap();
    let threads = app
        .community
        .comments
        .comment_threads(&users[2].1, school, post, Page::default())
        .await
        .unwrap();
    assert!(threads[0]["root"].is_null());
    let replies = app
        .community
        .comments
        .comment_replies(&users[2].1, school, root, Page::default())
        .await
        .unwrap();
    assert!(replies.iter().any(|r|r["id"]==reply["id"]&&r["reply_context"]==json!({"state":"unavailable"})));
    // An unavailable root without any readable descendants cannot be probed through replies.
    let inaccessible_root = Uuid::new_v4();
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status,visibility) VALUES($1,$2,$3,$4,'不可读根','approved','hidden')")
        .bind(inaccessible_root).bind(school).bind(post).bind(users[1].0).execute(&pool).await.unwrap();
    assert!(
        app.community
            .comments
            .comment_replies(&users[2].1, school, inaccessible_root, Page::default())
            .await
            .is_err()
    );
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!(
                    "/api/v1/schools/{school}/comment-threads/{inaccessible_root}/replies"
                ))
                .header("Authorization", format!("Bearer {}", users[2].2))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let report_target = Uuid::new_v4();
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status) VALUES($1,$2,$3,$4,'举报证据','approved')")
        .bind(report_target).bind(school).bind(post).bind(users[0].0).execute(&pool).await.unwrap();
    let report_path = format!("/api/v1/schools/{school}/comments/{report_target}/reports");
    let submit = |token: &str| {
        router.clone().oneshot(
            Request::builder()
                .method("POST")
                .uri(&report_path)
                .header("Authorization", format!("Bearer {token}"))
                .header("Content-Type", "application/vnd.api+json")
                .body(Body::from(include_str!(
                    "../../../api-contract/fixtures/comment-report-input.json"
                )))
                .unwrap(),
        )
    };
    assert_eq!(
        submit(&users[0].2).await.unwrap().status(),
        StatusCode::NOT_FOUND
    );
    let (first, second) = tokio::join!(submit(&users[1].2), submit(&users[1].2));
    let mut receipts = Vec::new();
    for response in [first.unwrap(), second.unwrap()] {
        assert_eq!(response.status(), StatusCode::OK);
        receipts.push(
            serde_json::from_slice::<Value>(
                &to_bytes(response.into_body(), usize::MAX).await.unwrap(),
            )
            .unwrap(),
        );
    }
    assert_eq!(receipts[0], receipts[1]);
    assert_eq!(receipts[0]["data"]["attributes"], json!({"state":"open"}));
    let case_id: Uuid = receipts[0]["data"]["id"].as_str().unwrap().parse().unwrap();
    assert!(
        app.community
            .cases
            .case_detail(&users[1].1, school, case_id)
            .await
            .is_err()
    );
    assert!(
        app.community
            .cases
            .case_detail(&actor, other, case_id)
            .await
            .is_err()
    );
    let filtered = app
        .community
        .cases
        .cases(
            &actor,
            school,
            Page {
                target_type: Some("comment".into()),
                comment_id: Some(report_target),
                created_from: Some(chrono::Utc::now().date_naive() - chrono::Days::new(1)),
                created_to: Some(chrono::Utc::now().date_naive() + chrono::Days::new(1)),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(filtered.len(), 1);
    assert!(filtered[0].get("comment_evidence").is_none());
    let detailed = app
        .community
        .cases
        .case_detail(&actor, school, case_id)
        .await
        .unwrap();
    assert_eq!(detailed.comment_evidence.unwrap()["content"], "举报证据");
    let management = app
        .community
        .comments
        .comments(
            &actor,
            school,
            None,
            Page {
                post_id: Some(post),
                author_id: Some(users[0].0),
                reported: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(management.len(), 1);
    assert_eq!(management[0]["report_count"], 1);
    let resolve = |revision, action| {
        serde_json::from_value(json!({"revision":1,"state":"resolved",
        "resolution":"已核实举报","comment_action":action,"comment_revision":revision}))
        .unwrap()
    };
    assert!(matches!(
        app.community
            .cases
            .resolve(&actor, school, case_id, resolve(2, "hide"))
            .await,
        Err(linjian_api::business::Error::Conflict)
    ));
    assert_eq!(
        app.community
            .cases
            .case_detail(&actor, school, case_id)
            .await
            .unwrap()
            .record
            .state
            .as_str(),
        "open"
    );
    app.community
        .comments
        .comment_visibility(
            &actor,
            school,
            report_target,
            serde_json::from_value(
                json!({"revision":1,"visibility":"hidden","reason":"先下架核对"}),
            )
            .unwrap(),
        )
        .await
        .unwrap();
    let retry = submit(&users[1].2).await.unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&to_bytes(retry.into_body(), usize::MAX).await.unwrap())
            .unwrap(),
        receipts[0]
    );
    assert_eq!(
        submit(&users[2].2).await.unwrap().status(),
        StatusCode::NOT_FOUND
    );
    assert!(matches!(
        app.community
            .comments
            .comment_context(&users[0].1, school, post, report_target)
            .await,
        Err(linjian_api::business::Error::NotFound)
    ));
    app.community
        .cases
        .resolve(&actor, school, case_id, resolve(2, "delete"))
        .await
        .unwrap();
    let deleted = app
        .community
        .comments
        .comment_detail(&actor, school, report_target)
        .await
        .unwrap();
    assert_eq!(deleted["deleted"], true);
    assert!(deleted.get("content").is_none());
    assert_eq!(
        deleted["disposition_history"][0]["detail"]["case_id"],
        case_id.to_string()
    );
    assert_eq!(
        deleted["disposition_history"][1]["detail"]["reason"],
        "先下架核对"
    );
    assert_eq!(
        app.community
            .cases
            .case_detail(&actor, school, case_id)
            .await
            .unwrap()
            .record
            .state
            .as_str(),
        "resolved"
    );
    // Final recursive privacy projection normalizes new nested objects, even after a query race.
    sqlx::query("UPDATE accounts SET lifecycle_state='cancelled' WHERE id=$1")
        .bind(users[0].0)
        .execute(&pool)
        .await
        .unwrap();
    let private:Value=sqlx::query_scalar("SELECT linjian_privacy_projection($1)").bind(json!({"reply_context":{"state":"available","id":root,"author_id":users[0].0,"author_name":"秘密昵称","excerpt":"秘密内容"}})).fetch_one(&pool).await.unwrap();
    assert_eq!(private["reply_context"], json!({"state":"unavailable"}));
    // A post owner's concurrent closure must not leak active users' nested parent quote.
    sqlx::query("UPDATE accounts SET lifecycle_state='cancelled' WHERE id=$1")
        .bind(owner)
        .execute(&pool)
        .await
        .unwrap();
    let private_post:Value=sqlx::query_scalar("SELECT linjian_privacy_projection($1)")
        .bind(json!({"id":last,"author_id":users[2].0,"post_id":post,"content":"当前正文","reply_context":{"state":"available","id":reply_id,"author_id":users[1].0,"author_name":"活跃父作者","excerpt":"不得残留的父正文"}}))
        .fetch_one(&pool).await.unwrap();
    assert_eq!(
        private_post["reply_context"],
        json!({"state":"unavailable"})
    );
    assert!(!private_post.to_string().contains("不得残留的父正文"));
    // Deferred snapshot-style insertion cannot disguise a cycle with an unrelated valid root.
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET CONSTRAINTS ALL DEFERRED")
        .execute(&mut *tx)
        .await
        .unwrap();
    let x = Uuid::new_v4();
    let y = Uuid::new_v4();
    for (id, parent) in [(x, y), (y, x)] {
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,parent_id,root_id,content) VALUES($1,$2,$3,$4,$5,$6,'非法环')")
            .bind(id).bind(school).bind(post).bind(users[1].0).bind(parent).bind(root).execute(&mut *tx).await.unwrap();
    }
    assert!(tx.commit().await.is_err());
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
