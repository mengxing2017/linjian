use crate::{
    Body, PgPool, Request, SchoolFixtures, ServiceExt, StatusCode, Uuid, Value, approve_post,
    bootstrap, database, isolated, to_bytes,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Error, Page, SessionKind},
    community::domain::{
        content_preference::ContentTarget,
        user_profile::{LikesVisibility, ProfileList, SetProfilePreferences},
    },
};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn profiles_scope_counts_lists_privacy_avatars_and_read_side_effects() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_profiles_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("manager", "校管", "test-password-at-least-12", true)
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
    let mut schools = Vec::new();
    for name in ["主页学校", "其他学校"] {
        schools.push(
            app.schools
                .create(&manager, name, 23.1, 113.3, ["广东省", "广州市", "天河区"])
                .await
                .unwrap()["id"]
                .as_str()
                .unwrap()
                .parse::<Uuid>()
                .unwrap(),
        );
    }
    let school = schools[0];
    let mut members = Vec::new();
    for name in ["author", "viewer", "third"] {
        let user = app
            .managed_accounts
            .bootstrap(name, name, "test-password-at-least-12", false)
            .await
            .unwrap();
        sqlx::query("WITH u AS (INSERT INTO miniapp_users(account_id,nickname,default_avatar_key) VALUES($1,$2,'student-v1-07') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM u").bind(user).bind(name).execute(&pool).await.unwrap();
        app.grant(&manager, school, user, "member").await.unwrap();
        members.push(
            IdentityRepository(app.pool.clone())
                .session(user, SessionKind::Miniapp, None)
                .await
                .unwrap(),
        );
    }
    let (_, author) = &members[0];
    let (token, viewer) = &members[1];
    let (_, third) = &members[2];
    let mut posts = Vec::new();
    for (index, owner) in [author.id, author.id, author.id, third.id]
        .into_iter()
        .enumerate()
    {
        let post = Uuid::new_v4();
        sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content) VALUES('miniapp',$1,$2,$3,$4,'帖子正文')").bind(post).bind(school).bind(owner).bind(format!("帖子{index}")).execute(&pool).await.unwrap();
        if index != 2 {
            approve_post(&pool, &manager, post).await;
        }
        posts.push(post);
    }
    sqlx::query("UPDATE posts SET audience='author_only' WHERE id=$1")
        .bind(posts[1])
        .execute(&pool)
        .await
        .unwrap();
    for (account, post, kind) in [
        (viewer.id, posts[0], "like"),
        (third.id, posts[0], "like"),
        (viewer.id, posts[0], "collect"),
        (author.id, posts[3], "collect"),
        (author.id, posts[3], "like"),
    ] {
        sqlx::query(
            "INSERT INTO post_reactions(school_id,post_id,account_id,kind) VALUES($1,$2,$3,$4)",
        )
        .bind(school)
        .bind(post)
        .bind(account)
        .bind(kind)
        .execute(&pool)
        .await
        .unwrap();
    }
    let comment = Uuid::new_v4();
    for (id, post, status) in [
        (comment, posts[0], "approved"),
        (Uuid::new_v4(), posts[0], "pending"),
        (Uuid::new_v4(), posts[1], "approved"),
    ] {
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status) VALUES($1,$2,$3,$4,'我发布的评论',$5)").bind(id).bind(school).bind(post).bind(author.id).bind(status).execute(&pool).await.unwrap();
    }
    app.community
        .interaction
        .follow(viewer, school, author.id, true)
        .await
        .unwrap();
    app.community
        .interaction
        .follow(author, school, third.id, true)
        .await
        .unwrap();
    let before: (i64,i64,i64) = sqlx::query_as("SELECT (SELECT count(*) FROM forum_outbox),(SELECT count(*) FROM notifications),(SELECT sum(browse)::bigint FROM posts)").fetch_one(&pool).await.unwrap();
    let own = app
        .community
        .user_profiles
        .user_profile(author, school, author.id)
        .await
        .unwrap();
    assert_eq!(own.stats.post_count, 3);
    assert_eq!(own.preference_revision, Some(0));
    let public = app
        .community
        .user_profiles
        .user_profile(viewer, school, author.id)
        .await
        .unwrap();
    assert_eq!(public.stats.post_count, 1);
    assert_eq!(public.stats.collection_count, 1);
    assert_eq!(public.stats.received_like_count, 2);
    assert_eq!(public.stats.received_collect_count, 1);
    assert_eq!(public.stats.following_count, 1);
    assert_eq!(public.stats.follower_count, 1);
    assert!(public.viewer.following && !public.viewer.can_view_likes);
    assert!(
        !serde_json::to_value(&public)
            .unwrap()
            .to_string()
            .contains("preference_revision")
    );
    assert!(matches!(
        app.community
            .user_profiles
            .user_profile_list(
                viewer,
                school,
                author.id,
                ProfileList::Likes,
                Page::default()
            )
            .await,
        Err(Error::ProfileLikesPrivate)
    ));
    let public_posts = app
        .community
        .user_profiles
        .user_profile_list(
            viewer,
            school,
            author.id,
            ProfileList::Posts,
            Page::default(),
        )
        .await
        .unwrap();
    assert_eq!(public_posts.len(), 1);
    assert!(public_posts[0].get("content").is_none());
    let comments = app
        .community
        .user_profiles
        .user_profile_list(
            viewer,
            school,
            author.id,
            ProfileList::Comments,
            Page::default(),
        )
        .await
        .unwrap();
    assert_eq!(comments.len(), 1);
    assert_eq!(comments[0]["id"], comment.to_string());
    assert!(comments[0].get("revision").is_none());
    let own_comments = app
        .community
        .user_profiles
        .user_profile_list(
            author,
            school,
            author.id,
            ProfileList::Comments,
            Page::default(),
        )
        .await
        .unwrap();
    assert!(
        own_comments
            .iter()
            .any(|row| row["audit_status"] == "pending")
    );
    assert!(own_comments.iter().all(|row| {
        row["revision"]
            .as_i64()
            .is_some_and(|revision| revision > 0)
    }));
    assert_eq!(
        app.community
            .user_profiles
            .user_profile_list(
                author,
                school,
                author.id,
                ProfileList::Comments,
                Page::default()
            )
            .await
            .unwrap()
            .len(),
        3
    );
    assert_eq!(
        app.community
            .user_profiles
            .user_profile_list(
                viewer,
                school,
                author.id,
                ProfileList::Followers,
                Page::default()
            )
            .await
            .unwrap()[0]["id"],
        viewer.id.to_string()
    );
    let router = linjian_api::http::app_router(app.clone());
    let profile_url = format!("/api/v1/schools/{school}/community-users/{}", author.id);
    let response = router
        .clone()
        .oneshot(
            Request::get(&profile_url)
                .header("Authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["Cache-Control"], "private, no-store");
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 1024 * 1024).await.unwrap())
            .unwrap();
    assert_eq!(body["data"]["type"], "community-user-profiles");
    for key in ["mobile", "account_kind", "avatar_asset_id", "history"] {
        assert!(body["data"]["attributes"].get(key).is_none());
    }
    let avatar = public.avatar_url.as_deref().unwrap();
    let response = router
        .clone()
        .oneshot(
            Request::get(avatar)
                .header("Authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["Content-Type"], "image/png");
    assert!(
        app.community_avatars
            .user_avatar(viewer, school, author.id, "student-v1-08")
            .await
            .is_err()
    );
    let private = router
        .clone()
        .oneshot(
            Request::get(format!("{profile_url}/liked-posts"))
                .header("Authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(private.status(), StatusCode::FORBIDDEN);
    let private: Value =
        serde_json::from_slice(&to_bytes(private.into_body(), 1024 * 1024).await.unwrap()).unwrap();
    assert_eq!(private["errors"][0]["code"], "profile_likes_private");
    let after: (i64,i64,i64) = sqlx::query_as("SELECT (SELECT count(*) FROM forum_outbox),(SELECT count(*) FROM notifications),(SELECT sum(browse)::bigint FROM posts)").fetch_one(&pool).await.unwrap();
    assert_eq!(before, after);
    let changed = app
        .community
        .user_profiles
        .set_profile_preferences(
            author,
            school,
            SetProfilePreferences {
                likes_visibility: LikesVisibility::Public,
                revision: 0,
            },
        )
        .await
        .unwrap();
    assert_eq!(changed.preference_revision, Some(1));
    assert!(
        app.community
            .user_profiles
            .set_profile_preferences(
                author,
                school,
                SetProfilePreferences {
                    likes_visibility: LikesVisibility::Private,
                    revision: 0
                }
            )
            .await
            .is_err()
    );
    assert_eq!(
        app.community
            .user_profiles
            .user_profile_list(
                viewer,
                school,
                author.id,
                ProfileList::Likes,
                Page::default()
            )
            .await
            .unwrap()
            .len(),
        1
    );
    app.community
        .content_preferences
        .set_content_preference(viewer, school, ContentTarget::Comment, comment, true)
        .await
        .unwrap();
    let folded_comments = app
        .community
        .user_profiles
        .user_profile_list(
            viewer,
            school,
            author.id,
            ProfileList::Comments,
            Page::default(),
        )
        .await
        .unwrap();
    assert_eq!(folded_comments[0]["state"], "personally_hidden");
    assert!(folded_comments[0].get("content").is_none());
    assert!(folded_comments[0].get("post").is_none());
    app.community
        .content_preferences
        .set_content_preference(viewer, school, ContentTarget::Post, posts[0], true)
        .await
        .unwrap();
    assert_eq!(
        app.community
            .user_profiles
            .user_profile(viewer, school, author.id)
            .await
            .unwrap()
            .stats
            .post_count,
        1
    );
    assert_eq!(
        app.community
            .user_profiles
            .user_profile(viewer, school, author.id)
            .await
            .unwrap()
            .stats
            .received_like_count,
        2
    );
    let folded_posts = app
        .community
        .user_profiles
        .user_profile_list(
            viewer,
            school,
            author.id,
            ProfileList::Posts,
            Page::default(),
        )
        .await
        .unwrap();
    assert_eq!(folded_posts[0]["state"], "personally_hidden");
    assert!(folded_posts[0].get("excerpt").is_none());
    assert!(
        app.community
            .user_profiles
            .user_profile(viewer, schools[1], author.id)
            .await
            .is_err()
    );
    sqlx::query("UPDATE miniapp_users SET status='banned' WHERE account_id=$1")
        .bind(author.id)
        .execute(&pool)
        .await
        .unwrap();
    app.community
        .user_profiles
        .set_profile_preferences(
            author,
            school,
            SetProfilePreferences {
                likes_visibility: LikesVisibility::Private,
                revision: 1,
            },
        )
        .await
        .unwrap();
    sqlx::query(
        "UPDATE school_memberships SET role='revoked' WHERE school_id=$1 AND account_id=$2",
    )
    .bind(school)
    .bind(author.id)
    .execute(&pool)
    .await
    .unwrap();
    assert!(
        app.community
            .user_profiles
            .user_profile(viewer, school, author.id)
            .await
            .is_err()
    );
    assert!(
        app.community_avatars
            .user_avatar(viewer, school, author.id, "student-v1-07")
            .await
            .is_err()
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
