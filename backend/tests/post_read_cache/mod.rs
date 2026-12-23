use super::{PgPool, SchoolFixtures, Uuid, approve_post, bootstrap, database, isolated};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Error, Page, SessionKind},
    community::south::adapter::postgres::PostReadCacheSettings,
};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn post_read_cache_preserves_viewer_projection_and_invalidates_across_instances() {
    let admin = PgPool::connect(&std::env::var("LINJIAN_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    let pool = isolated(
        &admin,
        &format!("forum_read_cache_{}", Uuid::new_v4().simple()),
    )
    .await;
    database::migrate(&pool).await.unwrap();
    let original = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let make_cached = || {
        bootstrap::build_application(
            pool.clone(),
            bootstrap::Options {
                post_read_cache: PostReadCacheSettings::Memory { detail: true },
                ..bootstrap::Options::local()
            },
        )
    };
    let first = make_cached();
    let second = make_cached();
    let author = original
        .managed_accounts
        .bootstrap("owner", "作者", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, owner) = IdentityRepository(original.pool.clone())
        .session(
            author,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = original
        .schools
        .create(
            &owner,
            "缓存学校",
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
    let mut readers = Vec::new();
    for username in ["reader1", "reader2"] {
        let account = original
            .managed_accounts
            .bootstrap(username, username, "test-password-at-least-12", false)
            .await
            .unwrap();
        sqlx::query("INSERT INTO miniapp_users(account_id,nickname) VALUES($1,$2)")
            .bind(account)
            .bind(username)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO miniapp_identities(app_id,openid,account_id) VALUES('fixture-app',$1,$2)",
        )
        .bind(username)
        .bind(account)
        .execute(&pool)
        .await
        .unwrap();
        original
            .grant(&owner, school, account, "member")
            .await
            .unwrap();
        let (_, viewer) = IdentityRepository(original.pool.clone())
            .session(account, SessionKind::Miniapp, None)
            .await
            .unwrap();
        readers.push(viewer);
    }
    let post = Uuid::new_v4();
    sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content) VALUES('web',$1,$2,$3,'缓存测试','公开正文')")
        .bind(post).bind(school).bind(author).execute(&pool).await.unwrap();
    approve_post(&pool, &owner, post).await;
    let page = Page {
        page_size: Some(10),
        ..Page::default()
    };
    let expected = original
        .community
        .posts
        .post_summaries(&readers[0], school, page.clone())
        .await
        .unwrap();
    assert_eq!(expected.len(), 1);
    for instance in [&first, &second] {
        assert_eq!(
            instance
                .community
                .posts
                .post_summaries(&readers[0], school, page.clone())
                .await
                .unwrap(),
            expected
        );
    }
    for instance in [&first, &second] {
        assert_eq!(
            instance
                .community
                .posts
                .detail(&readers[0], school, post)
                .await
                .unwrap()["content"],
            "公开正文"
        );
    }
    sqlx::query(
        "INSERT INTO post_content_preferences(id,school_id,account_id,post_id) VALUES($1,$2,$3,$4)",
    )
    .bind(Uuid::new_v4())
    .bind(school)
    .bind(readers[0].id)
    .bind(post)
    .execute(&pool)
    .await
    .unwrap();
    let folded = first
        .community
        .posts
        .post_summaries(&readers[0], school, page.clone())
        .await
        .unwrap();
    assert_eq!(
        folded,
        original
            .community
            .posts
            .post_summaries(&readers[0], school, page.clone())
            .await
            .unwrap()
    );
    assert!(folded[0].get("excerpt").is_none());
    assert_eq!(
        first
            .community
            .posts
            .detail(&readers[0], school, post)
            .await
            .unwrap()["state"],
        "personally_hidden"
    );
    assert_eq!(
        first
            .community
            .posts
            .post_summaries(&readers[1], school, page.clone())
            .await
            .unwrap(),
        expected
    );

    let read_version = || async {
        sqlx::query_scalar::<_, Uuid>("SELECT version FROM post_read_versions WHERE school_id=$1")
            .bind(school)
            .fetch_one(&pool)
            .await
            .unwrap()
    };
    let original_version = read_version().await;
    let hide = "UPDATE posts SET visibility='hidden',revision=revision+1 WHERE id=$1";
    let mut transaction = pool.begin().await.unwrap();
    sqlx::query(hide)
        .bind(post)
        .execute(&mut *transaction)
        .await
        .unwrap();
    assert_eq!(read_version().await, original_version);
    transaction.rollback().await.unwrap();
    assert_eq!(read_version().await, original_version);
    assert_eq!(
        second
            .community
            .posts
            .detail(&readers[1], school, post)
            .await
            .unwrap()["content"],
        "公开正文"
    );

    sqlx::query(hide).bind(post).execute(&pool).await.unwrap();
    assert_ne!(read_version().await, original_version);
    for instance in [&first, &second] {
        assert!(
            instance
                .community
                .posts
                .post_summaries(&readers[1], school, page.clone())
                .await
                .unwrap()
                .is_empty()
        );
        assert!(matches!(
            instance
                .community
                .posts
                .detail(&readers[1], school, post)
                .await,
            Err(Error::NotFound)
        ));
    }
    sqlx::query(
        "UPDATE school_memberships SET role='revoked' WHERE school_id=$1 AND account_id=$2",
    )
    .bind(school)
    .bind(readers[1].id)
    .execute(&pool)
    .await
    .unwrap();
    assert!(matches!(
        first
            .community
            .posts
            .post_summaries(&readers[1], school, page)
            .await,
        Err(Error::Forbidden)
    ));
}
