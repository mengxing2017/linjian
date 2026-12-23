use crate::{
    Body, PgPool, Request, SchoolFixtures, ServiceExt, StatusCode, Uuid, Value, approve_post,
    bootstrap, database, isolated, json, to_bytes,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Page, SessionKind},
    community::domain::{content_preference::ContentTarget, hot_posts::HotPostsQuery},
};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn preferences_are_private_idempotent_and_cover_threads_quotes_detail_hot_posts_and_restore()
{
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let name = format!("forum_preferences_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &name).await;
    database::migrate(&pool).await.unwrap();
    let media_root = std::env::temp_dir().join(&name);
    let files = linjian_api::media::south::adapter::filesystem::Files::open(
        linjian_api::media::config::Config::local(media_root.clone()),
    )
    .unwrap();
    let app = bootstrap::build_application(
        pool.clone(),
        bootstrap::Options {
            files,
            ..bootstrap::Options::local()
        },
    );
    let owner = app
        .managed_accounts
        .bootstrap("owner", "作者", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, author) = IdentityRepository(app.pool.clone())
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
            &author,
            "偏好校",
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
    sqlx::query("WITH u AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'读者') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM u").bind(reader).execute(&pool).await.unwrap();
    app.grant(&author, school, reader, "member").await.unwrap();
    let (token, viewer) = IdentityRepository(app.pool.clone())
        .session(reader, SessionKind::Miniapp, None)
        .await
        .unwrap();
    let post = Uuid::new_v4();
    sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content) VALUES('web',$1,$2,$3,'偏好测试','帖子正文')").bind(post).bind(school).bind(owner).execute(&pool).await.unwrap();
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2, 2)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let image = app
        .media
        .put(
            &author,
            school,
            "post_image",
            png.into_inner(),
            Uuid::new_v4(),
        )
        .await
        .unwrap();
    let asset: Uuid = image["id"].as_str().unwrap().parse().unwrap();
    app.community.post_commands.post(&author,school,Some(post),serde_json::from_value(json!({"revision":1,"title":"偏好测试","content":"帖子正文","image_asset_ids":[asset],"tags":[]})).unwrap()).await.unwrap();
    approve_post(&pool, &author, post).await;
    crate::assert_summary_equivalent(&app, &viewer, school, Page::default()).await;
    assert!(app.media.get(&viewer, school, asset).await.is_ok());
    let root = Uuid::new_v4();
    let reply = Uuid::new_v4();
    let leaf = Uuid::new_v4();
    for (id, parent, body) in [
        (root, None, "敏感根正文"),
        (reply, Some(root), "敏感中间正文"),
        (leaf, Some(reply), "保留叶回复"),
    ] {
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,parent_id,content,audit_status) VALUES($1,$2,$3,$4,$5,$6,'approved')").bind(id).bind(school).bind(post).bind(owner).bind(parent).bind(body).execute(&pool).await.unwrap();
    }
    for (kind, target) in [
        ("like", post),
        ("comment", root),
        ("comment", leaf),
        ("follow", owner),
    ] {
        sqlx::query("INSERT INTO notifications(id,school_id,account_id,kind,object_id) VALUES($1,$2,$3,$4,$5)")
            .bind(Uuid::new_v4()).bind(school).bind(reader).bind(kind).bind(target)
            .execute(&pool).await.unwrap();
    }
    let unread_before = app
        .community
        .notifications
        .notification_summary(&viewer, school)
        .await
        .unwrap()
        .unread_count;
    let account_unread_before = sqlx::query_scalar::<_, i64>(include_str!(
        "../../src/community/south/adapter/postgres/account_notification_summary.sql"
    ))
    .bind(school)
    .bind(reader)
    .fetch_one(&pool)
    .await
    .unwrap();
    let version: i64 = sqlx::query_scalar("SELECT revision FROM posts WHERE id=$1")
        .bind(post)
        .fetch_one(&pool)
        .await
        .unwrap();
    let events: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    let notices: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(
        app.community
            .content_preferences
            .set_content_preference(&author, school, ContentTarget::Post, post, true)
            .await
            .is_err()
    );
    for id in [root, reply] {
        for _ in 0..2 {
            app.community
                .content_preferences
                .set_content_preference(&viewer, school, ContentTarget::Comment, id, true)
                .await
                .unwrap();
        }
    }
    let threads = app
        .community
        .comments
        .comment_threads(&viewer, school, post, Page::default())
        .await
        .unwrap();
    let visible_notices = app
        .community
        .notifications
        .notifications(&viewer, school, Page::default())
        .await
        .unwrap();
    assert!(
        !visible_notices
            .iter()
            .any(|notice| notice["object_id"] == root.to_string())
    );
    assert!(
        visible_notices
            .iter()
            .any(|notice| notice["object_id"] == leaf.to_string())
    );
    assert_eq!(
        app.community
            .notifications
            .notification_summary(&viewer, school)
            .await
            .unwrap()
            .unread_count,
        unread_before - 1
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(include_str!(
            "../../src/community/south/adapter/postgres/account_notification_summary.sql"
        ))
        .bind(school)
        .bind(reader)
        .fetch_one(&pool)
        .await
        .unwrap(),
        account_unread_before - 1
    );
    assert_eq!(threads.len(), 1);
    assert_eq!(threads[0]["root"]["state"], "personally_hidden");
    assert!(threads[0]["root"]["author_name"].is_string());
    assert!(threads[0]["root"].get("content").is_none());
    assert_eq!(threads[0]["root_state"], "personally_hidden");
    assert_eq!(threads[0]["reply_count"], 2);
    assert_eq!(threads[0]["replies"].as_array().unwrap().len(), 2);
    assert_eq!(
        threads[0]["replies"][1]["reply_context"],
        json!({"state":"personally_hidden","id":reply})
    );
    assert!(!threads[0].to_string().contains("敏感"));
    let others = app
        .community
        .comments
        .comment_threads(&author, school, post, Page::default())
        .await
        .unwrap();
    assert!(others[0]["root"].is_object());
    assert_eq!(others[0]["reply_count"], 2);
    let context = app
        .community
        .comments
        .comment_context(&viewer, school, post, reply)
        .await
        .unwrap();
    assert_eq!(context["target_id"], reply.to_string());
    assert_eq!(context["replies"][0]["state"], "personally_hidden");
    assert!(!context.to_string().contains("敏感"));
    assert_eq!(
        app.community
            .comments
            .comment_context(&viewer, school, post, leaf)
            .await
            .unwrap()["target_id"],
        leaf.to_string()
    );
    let prefs = app
        .community
        .content_preferences
        .content_preferences(&viewer, school, ContentTarget::Comment, Page::default())
        .await
        .unwrap();
    assert_eq!(prefs.len(), 2);
    assert!(!json!(prefs).to_string().contains("正文"));
    // Filtering and context page computation must share the exact same predicate.
    let mut later = Vec::new();
    for i in 1..=31_i32 {
        let id = Uuid::new_v4();
        later.push(id);
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,parent_id,content,audit_status,created_at) VALUES($1,$2,$3,$4,$5,'分页回复','approved',now()+make_interval(secs=>$6))")
            .bind(id).bind(school).bind(post).bind(owner).bind(root).bind(f64::from(i)).execute(&pool).await.unwrap();
    }
    let pending_root = Uuid::new_v4();
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status) VALUES($1,$2,$3,$4,'待审回复的根','approved')").bind(pending_root).bind(school).bind(post).bind(owner).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,parent_id,content,audit_status) SELECT gen_random_uuid(),$1,$2,$3,$4,'自己的待审回复','pending' FROM generate_series(1,3)")
        .bind(school).bind(post).bind(reader).bind(pending_root).execute(&pool).await.unwrap();
    let pending_threads = app
        .community
        .comments
        .comment_threads(&viewer, school, post, Page::default())
        .await
        .unwrap();
    let pending_thread = pending_threads
        .iter()
        .find(|thread| thread["id"] == pending_root.to_string())
        .unwrap();
    assert_eq!(pending_thread["reply_count"], 0);
    assert_eq!(pending_thread["has_more_replies"], true);
    assert_eq!(pending_thread["replies"].as_array().unwrap().len(), 2);
    assert_eq!(
        app.community
            .comments
            .comment_replies(&viewer, school, pending_root, Page::default())
            .await
            .unwrap()
            .len(),
        3
    );
    let target = *later.last().unwrap();
    assert_eq!(
        app.community
            .comments
            .comment_context(&viewer, school, post, target)
            .await
            .unwrap()["page"]["number"],
        2
    );
    for id in &later[..2] {
        app.community
            .content_preferences
            .set_content_preference(&viewer, school, ContentTarget::Comment, *id, true)
            .await
            .unwrap();
    }
    let located = app
        .community
        .comments
        .comment_context(&viewer, school, post, target)
        .await
        .unwrap();
    assert_eq!(located["page"]["number"], 2);
    assert_eq!(located["reply_count"], 33);
    assert_eq!(located["replies"].as_array().unwrap().len(), 3);
    assert!(
        app.community
            .content_preferences
            .set_content_preference(&viewer, Uuid::new_v4(), ContentTarget::Post, post, true)
            .await
            .is_err()
    );
    // An administrator's private reading preference must not hide moderation evidence.
    let manager_id = app
        .managed_accounts
        .bootstrap("manager", "管理读者", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, manager) = IdentityRepository(app.pool.clone())
        .session(
            manager_id,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    app.community
        .content_preferences
        .set_content_preference(&manager, school, ContentTarget::Comment, root, true)
        .await
        .unwrap();
    app.community
        .content_preferences
        .set_content_preference(&manager, school, ContentTarget::Post, post, true)
        .await
        .unwrap();
    assert_eq!(
        app.community
            .posts
            .detail(&manager, school, post)
            .await
            .unwrap()["state"],
        "personally_hidden"
    );
    assert!(app.media.get(&manager, school, asset).await.is_ok());
    assert!(
        app.media
            .feed_thumbnail(&manager, school, asset)
            .await
            .is_ok()
    );
    assert!(
        app.community
            .post_management
            .management_detail(&manager, school, post)
            .await
            .is_ok()
    );
    assert!(
        app.community
            .comments
            .comments(
                &manager,
                school,
                None,
                Page {
                    search: Some("敏感根正文".into()),
                    ..Default::default()
                }
            )
            .await
            .unwrap()
            .iter()
            .any(|item| item["id"] == root.to_string())
    );
    for _ in 0..2 {
        app.community
            .content_preferences
            .set_content_preference(&viewer, school, ContentTarget::Post, post, true)
            .await
            .unwrap();
    }
    assert!(app.media.get(&viewer, school, asset).await.is_err());
    let visible_notices = app
        .community
        .notifications
        .notifications(&viewer, school, Page::default())
        .await
        .unwrap();
    assert!(!visible_notices.iter().any(|notice| {
        [post.to_string(), root.to_string(), leaf.to_string()]
            .contains(&notice["object_id"].as_str().unwrap().to_owned())
    }));
    assert!(
        visible_notices
            .iter()
            .any(|notice| notice["object_id"] == owner.to_string())
    );
    assert_eq!(
        app.community
            .notifications
            .notification_summary(&viewer, school)
            .await
            .unwrap()
            .unread_count,
        unread_before - 3
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(include_str!(
            "../../src/community/south/adapter/postgres/account_notification_summary.sql"
        ))
        .bind(school)
        .bind(reader)
        .fetch_one(&pool)
        .await
        .unwrap(),
        account_unread_before - 3
    );
    assert!(
        app.media
            .feed_thumbnail(&viewer, school, asset)
            .await
            .is_err()
    );
    let folded = app
        .community
        .posts
        .posts(&viewer, school, Page::default())
        .await
        .unwrap();
    assert_eq!(folded.len(), 1);
    assert_eq!(folded[0]["state"], "personally_hidden");
    assert!(folded[0]["author_name"].is_string());
    for field in [
        "content",
        "title",
        "images",
        "like_count",
        "comment_count",
        "display_label",
        "content_segments",
    ] {
        assert!(folded[0].get(field).is_none(), "leaked field: {field}");
    }
    assert!(
        app.community
            .hot_posts
            .hot_posts(&viewer, school, HotPostsQuery::default())
            .await
            .unwrap()
            .items
            .is_empty()
    );
    assert!(
        app.community
            .comments
            .comments(&viewer, school, Some(post), Page::default())
            .await
            .unwrap()
            .is_empty()
    );
    assert!(
        app.community
            .comments
            .comment_threads(&viewer, school, post, Page::default())
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        app.community
            .posts
            .detail(&viewer, school, post)
            .await
            .unwrap()["state"],
        "personally_hidden"
    );
    let pending = Uuid::new_v4();
    sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content) VALUES('miniapp',$1,$2,$3,'待审','自己的待审正文')").bind(pending).bind(school).bind(reader).execute(&pool).await.unwrap();
    let router = linjian_api::http::app_router(app.clone());
    crate::assert_summary_equivalent(&app, &viewer, school, Page::default()).await;
    for path in ["posts", "post-summaries"] {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/schools/{school}/{path}"))
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 1024 * 1024).await.unwrap())
                .unwrap();
        assert_eq!(body["data"][0]["type"], "personally-hidden-posts");
        assert!(body["data"][0]["attributes"]["author_name"].is_string());
        assert!(!body.to_string().contains("正文"));
        assert!(body["data"][0]["attributes"].get("images").is_none());
    }
    for visibility in ["visible", "hidden"] {
        sqlx::query("UPDATE posts SET visibility=$2 WHERE id=$1")
            .bind(pending)
            .bind(visibility)
            .execute(&pool)
            .await
            .unwrap();
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/v1/schools/{school}/posts/{pending}/interaction-state"
                    ))
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 1024 * 1024).await.unwrap())
                .unwrap();
        assert_eq!(body["data"]["type"], "post-interaction-states");
        assert_eq!(body["data"]["attributes"]["audit_status"], "pending");
    }
    sqlx::query("DELETE FROM posts WHERE id=$1")
        .bind(pending)
        .execute(&pool)
        .await
        .unwrap();
    for path in [
        format!("posts/{post}"),
        format!("posts/{post}/interaction-state"),
        format!("posts/{post}/comments/{leaf}/context"),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/schools/{school}/{path}"))
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 1024 * 1024).await.unwrap())
                .unwrap();
        assert_eq!(body["data"]["type"], "personally-hidden-content");
        assert!(!body.to_string().contains("正文"));
    }
    let response=router.clone().oneshot(Request::builder().uri(format!("/api/v1/schools/{school}/me/content-preferences?target_type=comment&page[number]=1&page[size]=1")).header("authorization",format!("Bearer {token}")).body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 1024 * 1024).await.unwrap())
            .unwrap();
    assert_eq!(body["data"].as_array().unwrap().len(), 1);
    assert_eq!(body["meta"]["page"]["has_more"], true);
    assert_eq!(body["data"][0]["attributes"]["available"], false);
    let response = router
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri(format!(
                    "/api/v1/schools/{school}/posts/{post}/content-preference"
                ))
                .header("authorization", format!("Bearer {token}"))
                .header("content-type", "application/vnd.api+json")
                .body(Body::from(
                    json!({"data":{"type":"content-preferences","attributes":{"disliked":true}}})
                        .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    for _ in 0..2 {
        app.community
            .content_preferences
            .set_content_preference(&viewer, school, ContentTarget::Post, post, false)
            .await
            .unwrap();
    }
    assert_eq!(
        app.community
            .posts
            .detail(&viewer, school, post)
            .await
            .unwrap()["content"],
        "帖子正文"
    );
    assert_eq!(
        app.community
            .notifications
            .notification_summary(&viewer, school)
            .await
            .unwrap()
            .unread_count,
        unread_before - 1
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(include_str!(
            "../../src/community/south/adapter/postgres/account_notification_summary.sql"
        ))
        .bind(school)
        .bind(reader)
        .fetch_one(&pool)
        .await
        .unwrap(),
        account_unread_before - 1
    );
    sqlx::query("UPDATE comments SET deleted=true WHERE id=$1")
        .bind(reply)
        .execute(&pool)
        .await
        .unwrap();
    app.community
        .content_preferences
        .set_content_preference(&viewer, school, ContentTarget::Comment, reply, false)
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT revision FROM posts WHERE id=$1")
            .bind(post)
            .fetch_one(&pool)
            .await
            .unwrap(),
        version
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        events
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM notifications")
            .fetch_one(&pool)
            .await
            .unwrap(),
        notices
    );
    std::fs::remove_dir_all(media_root).unwrap();
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
