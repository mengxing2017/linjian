use crate::{
    Body, PgPool, Request, SchoolFixtures, ServiceExt, StatusCode, Uuid, Value, approve_post,
    bootstrap, database, isolated, json, to_bytes,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Page, SessionKind},
    community::domain::content_preference::ContentTarget,
    miniapp_users::{
        domain::ProfileInput,
        south::{adapter::postgres::Repository, port::ProfileStore},
    },
};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn community_avatars_follow_content_visibility_and_current_profile_without_asset_disclosure()
{
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated URL required"),
    )
    .await
    .unwrap();
    let name = format!("forum_avatars_{}", Uuid::new_v4().simple());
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
            files: files.clone(),
            ..bootstrap::Options::local()
        },
    );
    let owner = app
        .managed_accounts
        .bootstrap("owner", "校管", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, manager) = IdentityRepository(app.pool.clone())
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
            &manager,
            "头像校",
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
    let other_school: Uuid = app
        .schools
        .create(
            &manager,
            "其他校",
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
    let mut members = Vec::new();
    for key in ["author", "reader"] {
        let id = app
            .managed_accounts
            .bootstrap(key, key, "test-password-at-least-12", false)
            .await
            .unwrap();
        sqlx::query("WITH u AS (INSERT INTO miniapp_users(account_id,nickname,default_avatar_key) VALUES($1,$2,'student-v1-07') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM u").bind(id).bind(key).execute(&pool).await.unwrap();
        app.grant(&manager, school, id, "member").await.unwrap();
        members.push(
            IdentityRepository(app.pool.clone())
                .session(id, SessionKind::Miniapp, None)
                .await
                .unwrap(),
        );
    }
    let (author_token, author) = &members[0];
    let (reader_token, reader) = &members[1];
    let post = Uuid::new_v4();
    sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content) VALUES('miniapp',$1,$2,$3,'头像帖子','正文')").bind(post).bind(school).bind(author.id).execute(&pool).await.unwrap();
    approve_post(&pool, &manager, post).await;
    let comment = Uuid::new_v4();
    let pending = Uuid::new_v4();
    for (id, status) in [(comment, "approved"), (pending, "pending")] {
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status) VALUES($1,$2,$3,$4,'评论',$5)").bind(id).bind(school).bind(post).bind(author.id).bind(status).execute(&pool).await.unwrap();
    }
    let revision_before: i64 = sqlx::query_scalar("SELECT revision FROM posts WHERE id=$1")
        .bind(post)
        .fetch_one(&pool)
        .await
        .unwrap();
    let outbox_before: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    let initial = app
        .community
        .posts
        .posts(reader, school, Page::default())
        .await
        .unwrap();
    assert_eq!(
        initial[0]["author_avatar_url"],
        "/api/v1/miniapp/default-avatar-assets/student-v1-07"
    );
    assert_eq!(initial[0]["author_avatar_version"], "student-v1-07");
    let repo = Repository(pool.clone());
    let mut profile = repo.own(author.id).await.unwrap();
    let mut assets = Vec::new();
    for color in [30, 200] {
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
            3,
            3,
            image::Rgb([color, 50, 90]),
        ))
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
        let asset = repo
            .upload(author, png.into_inner(), files.clone())
            .await
            .unwrap();
        profile = repo
            .profile(
                author,
                ProfileInput {
                    nickname: "author".into(),
                    avatar_asset_id: Some(asset),
                    default_avatar_key: None,
                    revision: profile.revision,
                },
            )
            .await
            .unwrap();
        assets.push(asset);
    }
    let old = assets[0];
    let current = assets[1];
    assert!(repo.avatar(reader, current, files.clone()).await.is_err());
    let router = linjian_api::http::app_router(app.clone());
    let post_url = format!("/api/v1/schools/{school}/posts/{post}/author-avatar?v={current}");
    let comment_url =
        format!("/api/v1/schools/{school}/comments/{comment}/author-avatar?v={current}");
    let expected = repo.avatar(author, current, files.clone()).await.unwrap();
    for url in [
        &post_url,
        &comment_url,
        &format!("/api/v1/schools/{school}/posts/{post}/author-avatar?v={old}"),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::get(url)
                    .header("Authorization", format!("Bearer {reader_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()["Cache-Control"], "private, no-store");
        assert_eq!(response.headers()["X-Content-Type-Options"], "nosniff");
        assert_eq!(response.headers()["Content-Type"], expected.0);
        assert_eq!(
            to_bytes(response.into_body(), 1024 * 1024)
                .await
                .unwrap()
                .as_ref(),
            expected.1
        );
    }
    let posts = app
        .community
        .posts
        .posts(reader, school, Page::default())
        .await
        .unwrap();
    assert_eq!(posts[0]["author_avatar_url"], post_url);
    assert_eq!(posts[0]["author_avatar_version"], current.to_string());
    assert_eq!(
        app.community
            .posts
            .post_summaries(reader, school, Page::default())
            .await
            .unwrap()[0]["author_avatar_url"],
        post_url
    );
    assert_eq!(
        app.community
            .posts
            .detail(reader, school, post)
            .await
            .unwrap()["author_avatar_url"],
        post_url
    );
    assert_eq!(
        app.community
            .comments
            .comment_threads(reader, school, post, Page::default())
            .await
            .unwrap()
            .iter()
            .find_map(|t| (t["root"]["id"] == comment.to_string())
                .then_some(&t["root"]["author_avatar_url"])),
        Some(&json!(comment_url))
    );
    assert_eq!(
        app.community
            .comments
            .comments(reader, school, Some(post), Page::default())
            .await
            .unwrap()[0]["author_avatar_url"],
        comment_url
    );
    assert!(
        app.community_avatars
            .author_avatar(reader, other_school, ContentTarget::Post, post)
            .await
            .is_err()
    );
    assert!(
        app.community_avatars
            .author_avatar(reader, school, ContentTarget::Comment, pending)
            .await
            .is_err()
    );
    assert!(
        app.community_avatars
            .author_avatar(author, school, ContentTarget::Comment, pending)
            .await
            .is_ok()
    );
    app.community
        .content_preferences
        .set_content_preference(reader, school, ContentTarget::Comment, comment, true)
        .await
        .unwrap();
    assert!(
        app.community_avatars
            .author_avatar(reader, school, ContentTarget::Comment, comment)
            .await
            .is_ok()
    );
    assert!(
        app.community_avatars
            .author_avatar(&manager, school, ContentTarget::Comment, comment)
            .await
            .is_ok()
    );
    app.community
        .content_preferences
        .set_content_preference(reader, school, ContentTarget::Comment, comment, false)
        .await
        .unwrap();
    app.community
        .content_preferences
        .set_content_preference(reader, school, ContentTarget::Post, post, true)
        .await
        .unwrap();
    assert!(
        app.community_avatars
            .author_avatar(reader, school, ContentTarget::Post, post)
            .await
            .is_ok()
    );
    assert!(
        app.community_avatars
            .author_avatar(reader, school, ContentTarget::Comment, comment)
            .await
            .is_err()
    );
    let hidden = app
        .community
        .posts
        .detail(reader, school, post)
        .await
        .unwrap();
    assert!(hidden.get("author_avatar_url").is_none());
    assert!(hidden.get("author_avatar_version").is_none());
    app.community
        .content_preferences
        .set_content_preference(reader, school, ContentTarget::Post, post, false)
        .await
        .unwrap();
    let fresh = repo
        .profile(
            author,
            ProfileInput {
                nickname: "author".into(),
                avatar_asset_id: None,
                default_avatar_key: Some("student-v1-02".into()),
                revision: profile.revision,
            },
        )
        .await
        .unwrap();
    assert_eq!(fresh.avatar_asset_id, None);
    let after = app
        .community
        .posts
        .detail(reader, school, post)
        .await
        .unwrap();
    assert_eq!(after["author_avatar_version"], "student-v1-02");
    assert_eq!(
        app.community_avatars
            .author_avatar(reader, school, ContentTarget::Post, post)
            .await
            .unwrap()
            .1,
        linjian_api::media::default_avatars::bytes("student-v1-02").unwrap()
    );
    let revision: i64 = sqlx::query_scalar("SELECT revision FROM posts WHERE id=$1")
        .bind(post)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(revision, revision_before);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        outbox_before
    );
    sqlx::query("UPDATE posts SET audit_status='pending' WHERE id=$1")
        .bind(post)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.community_avatars
            .author_avatar(reader, school, ContentTarget::Post, post)
            .await
            .is_err()
    );
    assert!(
        app.community_avatars
            .author_avatar(&manager, school, ContentTarget::Post, post)
            .await
            .is_err()
    );
    assert!(
        app.community_avatars
            .author_avatar(author, school, ContentTarget::Post, post)
            .await
            .is_ok()
    );
    assert!(
        app.community_avatars
            .author_avatar(author, school, ContentTarget::Comment, pending)
            .await
            .is_ok()
    );
    assert!(
        app.community_avatars
            .author_avatar(reader, school, ContentTarget::Comment, comment)
            .await
            .is_err()
    );
    // Lifecycle privacy projection clears both identity-image fields, including opaque versions.
    let scrubbed:Value=sqlx::query_scalar("SELECT linjian_privacy_apply($1,$2,'{}','{}')").bind(json!({"author_id":author.id,"author_avatar_url":post_url,"author_avatar_version":current})).bind(json!({author.id.to_string():true})).fetch_one(&pool).await.unwrap();
    assert!(scrubbed["author_avatar_url"].is_null());
    assert!(scrubbed["author_avatar_version"].is_null());
    sqlx::query("UPDATE accounts SET lifecycle_state='closing',active=false WHERE id=$1")
        .bind(author.id)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.community_avatars
            .author_avatar(reader, school, ContentTarget::Post, post)
            .await
            .is_err()
    );
    let response = router
        .oneshot(
            Request::get(comment_url)
                .header("Authorization", format!("Bearer {author_token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_ne!(response.status(), StatusCode::OK);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    let _ = std::fs::remove_dir_all(media_root);
}
