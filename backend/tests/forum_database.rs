use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
mod community_avatars;
mod content_preferences;
mod direct_messages;
mod operations_fixture;
mod pool_governance;
mod post_audience;
mod post_read_cache;
mod source_bindings;
mod user_profiles;
mod verification_review;
mod write_locking;
use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use linjian_api::{bootstrap, database, migration};
use serde_json::{Value, json};
use sqlx::{PgPool, postgres::PgPoolOptions};
use tower::ServiceExt;
use uuid::Uuid;
#[path = "account_cancellation/mod.rs"]
mod account_cancellation_tests;
#[path = "admin_login/mod.rs"]
mod admin_login_tests;
#[path = "audit/mod.rs"]
mod audit_tests;
#[path = "banner_carousel/mod.rs"]
mod banner_carousel_tests;
#[path = "comment_threads/mod.rs"]
mod comment_threads_tests;
mod home_entries;
mod home_popups;
#[path = "hot_posts/mod.rs"]
mod hot_posts_tests;
#[path = "legal_onboarding/mod.rs"]
mod legal_onboarding_tests;
mod member_permissions_fixture;
#[path = "member_permissions/mod.rs"]
mod member_permissions_tests;
#[path = "message_advertisements/mod.rs"]
mod message_advertisements_tests;
#[path = "notification_summary/mod.rs"]
mod notification_summary_tests;
#[path = "operation_services/mod.rs"]
mod operation_services_tests;
#[path = "persistent_sessions/mod.rs"]
mod persistent_sessions_tests;
#[path = "phone_bindings/mod.rs"]
mod phone_bindings_tests;
mod platform_admin_accounts;
#[path = "post_content/mod.rs"]
mod post_content_tests;
#[path = "post_deletion/mod.rs"]
mod post_deletion_tests;
#[path = "post_interactions/mod.rs"]
mod post_interactions_tests;
#[path = "post_search/mod.rs"]
mod post_search_tests;
#[path = "post_seed/mod.rs"]
mod post_seed_tests;
#[path = "school_changes/mod.rs"]
mod school_changes_tests;
#[path = "school_recommendations/mod.rs"]
mod school_recommendations_tests;
use member_permissions_fixture::SchoolFixtures;

async fn assert_summary_equivalent(
    app: &bootstrap::Application,
    actor: &linjian_api::business::Actor,
    school: Uuid,
    page: linjian_api::business::Page,
) {
    let expected: Vec<Value> = app
        .community
        .posts
        .posts(actor, school, page.clone())
        .await
        .unwrap()
        .into_iter()
        .map(|row| linjian_api::community::domain::public_post::summary(row).unwrap())
        .collect();
    let actual = app
        .community
        .posts
        .post_summaries(actor, school, page)
        .await
        .unwrap();
    assert_eq!(actual, expected);
}

async fn isolated(admin: &PgPool, name: &str) -> PgPool {
    isolated_with_connections(admin, name, 5).await
}

async fn isolated_with_connections(admin: &PgPool, name: &str, maximum: u32) -> PgPool {
    sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA {name}")))
        .execute(admin)
        .await
        .unwrap();
    let name = name.to_owned();
    PgPoolOptions::new()
        .max_connections(maximum)
        .after_connect(move |connection, _| {
            let query = format!("SET search_path TO {name}");
            Box::pin(async move {
                sqlx::query(sqlx::AssertSqlSafe(query))
                    .execute(connection)
                    .await?;
                Ok(())
            })
        })
        .connect(&std::env::var("LINJIAN_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap()
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn file_coordination_keeps_the_pool_slot_and_reuses_a_single_connection() {
    use linjian_api::media::south::adapter::lifecycle::FileLock;
    use sqlx::Connection;
    let url = std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required");
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .connect(&url)
        .await
        .unwrap();
    let mut lock = FileLock::shared(&pool).await.unwrap();
    let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&mut *lock.connection)
        .await
        .unwrap();
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(100), pool.acquire())
            .await
            .is_err()
    );
    assert_eq!(pool.size(), 1);
    let mut transaction = lock.connection.begin().await.unwrap();
    let value: i32 = sqlx::query_scalar("SELECT 1")
        .fetch_one(&mut *transaction)
        .await
        .unwrap();
    assert_eq!(value, 1);
    transaction.commit().await.unwrap();
    lock.release().await.unwrap();
    let replacement: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_ne!(pid, replacement);
    let lock = FileLock::shared(&pool).await.unwrap();
    drop(lock);
    tokio::time::timeout(std::time::Duration::from_secs(2), async {
        sqlx::query("SELECT 1").execute(&pool).await.unwrap();
    })
    .await
    .unwrap();
    assert!(pool.size() <= 1);
    pool.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn fresh_baseline_rejects_nonempty_schema_and_incompatible_ledger() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_refuse_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    sqlx::raw_sql("CREATE TABLE existing_data(value int); INSERT INTO existing_data VALUES (7)")
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(database::migrate(&pool).await,
        Err(sqlx::migrate::MigrateError::ExecuteMigration(error, 1)) if error.to_string().contains("requires an empty schema")));
    sqlx::query("INSERT INTO _sqlx_migrations(version, description, success, checksum, execution_time) VALUES (1, 'old identity migration', true, '\\x01', 0)")
        .execute(&pool).await.unwrap();
    assert!(matches!(
        database::migrate(&pool).await,
        Err(sqlx::migrate::MigrateError::VersionMismatch(1))
    ));
    assert_eq!(
        sqlx::query_scalar::<_, i32>("SELECT value FROM existing_data")
            .fetch_one(&pool)
            .await
            .unwrap(),
        7
    );
    assert!(
        !sqlx::query_scalar::<_, bool>("SELECT to_regclass('application_metadata') IS NOT NULL")
            .fetch_one(&pool)
            .await
            .unwrap()
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn fresh_baseline_initializes_once_with_current_constraints() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_baseline_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    database::migrate(&pool).await.unwrap();
    sqlx::raw_sql(include_str!("fresh_baseline.sql"))
        .execute(&pool)
        .await
        .unwrap();
    sqlx::raw_sql(include_str!("source_messages.sql"))
        .execute(&pool)
        .await
        .unwrap();
    let applied: i64 = sqlx::query_scalar("SELECT count(*) FROM _sqlx_migrations WHERE success")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(applied as usize, database::MIGRATOR.iter().count());
    assert_eq!(
        database::MIGRATOR
            .iter()
            .map(|migration| migration.version)
            .collect::<Vec<_>>(),
        (1..=14).collect::<Vec<_>>()
    );
    let router = linjian_api::http::app_router(bootstrap::build_application(
        pool.clone(),
        bootstrap::Options::local(),
    ));
    let school = Uuid::new_v4();
    for (method, path) in [
        ("GET", "/api/v1/platform/resources".to_owned()),
        ("GET", format!("/api/v1/schools/{school}/resources")),
        (
            "GET",
            format!("/api/v1/schools/{school}/published-resources"),
        ),
        ("POST", "/api/v1/platform/resource-previews".to_owned()),
        ("POST", "/api/v1/platform/resource-publications".to_owned()),
        (
            "POST",
            format!("/api/v1/schools/{school}/resource-previews"),
        ),
        (
            "POST",
            format!("/api/v1/schools/{school}/resource-publications"),
        ),
        (
            "POST",
            format!("/api/v1/schools/{school}/resources/{school}/click"),
        ),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(&path)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{method} {path}");
        assert_eq!(
            response.headers()["content-type"],
            "application/vnd.api+json"
        );
    }
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

async fn approve_post(pool: &PgPool, actor: &linjian_api::business::Actor, post: Uuid) -> Value {
    let row: Value = sqlx::query_scalar("SELECT linjian_post_document(p) FROM posts p WHERE id=$1")
        .bind(post)
        .fetch_one(pool)
        .await
        .unwrap();
    bootstrap::build_application(pool.clone(), bootstrap::Options::local()).community.reviews.moderate(actor, row["school_id"].as_str().unwrap().parse().unwrap(), post,
        serde_json::from_value(json!({"decision":"approved","reason":"测试审核","revision":row["revision"],"review_digest":linjian_api::community::domain::review::digest(&row).unwrap()})).unwrap(), false).await.unwrap()
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn full_text_review_read_only_scope_and_version_fencing() {
    use linjian_api::{business::Page, community::domain::review::digest};
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_review_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "后台显示名", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (token, actor) = IdentityRepository(app.pool.clone())
        .session(
            root,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &actor,
            "全文审核校",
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
    let content = format!("{}\n<script>正文末尾 😀</script>", "全文".repeat(9980));
    let post = app
        .community.post_commands
        .post(
            &actor,
            school,
            None,
            serde_json::from_value(
                json!({"title":"完整审核标题","content":content,"image_asset_ids":[],"tags":["校园"]}),
            )
            .unwrap(),
        )
        .await
        .unwrap();
    let id: Uuid = post["id"].as_str().unwrap().parse().unwrap();
    let before: (i64,i64,i64) = sqlx::query_as("SELECT (SELECT browse FROM posts WHERE id=$1),(SELECT count(*) FROM forum_outbox),(SELECT count(*) FROM forum_publication_snapshots)").bind(id).fetch_one(&pool).await.unwrap();
    let review = app
        .community
        .reviews
        .review(&actor, school, id)
        .await
        .unwrap();
    assert_eq!(review.content, content);
    assert_eq!(review.school_name, "全文审核校");
    assert_eq!(review.author_nickname, "后台显示名");
    assert_eq!(review.review_digest, digest(&post).unwrap());
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'微信注册昵称') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile ON CONFLICT DO NOTHING")
        .bind(root)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        app.community
            .reviews
            .review(&actor, school, id)
            .await
            .unwrap()
            .author_nickname,
        "微信注册昵称"
    );
    let after: (i64,i64,i64) = sqlx::query_as("SELECT (SELECT browse FROM posts WHERE id=$1),(SELECT count(*) FROM forum_outbox),(SELECT count(*) FROM forum_publication_snapshots)").bind(id).fetch_one(&pool).await.unwrap();
    assert_eq!(
        before, after,
        "review reads must have no business side effects"
    );
    let mut bearer = actor.clone();
    bearer.session_kind = linjian_api::business::SessionKind::Miniapp;
    assert!(
        app.community
            .reviews
            .review(&bearer, school, id)
            .await
            .is_err()
    );
    let mut member = actor.clone();
    member.platform_admin = false;
    member.grants.clear();
    assert!(
        app.community
            .reviews
            .reviews(&member, school, Page::default())
            .await
            .is_err()
    );
    assert!(
        app.community
            .reviews
            .review(&actor, other, id)
            .await
            .is_err()
    );
    let rows = app
        .community
        .reviews
        .reviews(
            &actor,
            school,
            Page {
                search: Some("正文末尾".into()),
                status: Some("pending".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].content, content);
    let router = linjian_api::http::app_router(app.clone());
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!(
                    "/api/v1/schools/{school}/post-reviews?page%5Bsize%5D=1"
                ))
                .header("Cookie", format!("linjian_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["cache-control"], "private, no-store");
    let doc: Value =
        // Raw text plus the additive emoji display projection must both fit.
        serde_json::from_slice(&to_bytes(response.into_body(), 200000).await.unwrap()).unwrap();
    assert_eq!(doc["data"][0]["type"], "post-reviews");
    assert_eq!(doc["data"][0]["attributes"]["content"], content);
    assert!(doc["data"][0]["attributes"].get("summary").is_none());
    for fingerprint in [None, Some("tampered")] {
        let decision = serde_json::from_value(
            json!({"revision":review.revision,"decision":"approved","review_digest":fingerprint}),
        )
        .unwrap();
        assert!(
            app.community
                .reviews
                .moderate(&actor, school, id, decision, false)
                .await
                .is_err()
        );
    }
    let edited=app.community.post_commands.post(&actor,school,Some(id),serde_json::from_value(json!({"title":"完整审核标题","content":"变更后的全文","image_asset_ids":[],"tags":[],"revision":review.revision})).unwrap()).await.unwrap();
    let decision=serde_json::from_value(json!({"revision":edited["revision"],"decision":"approved","review_digest":review.review_digest})).unwrap();
    assert!(
        app.community
            .reviews
            .moderate(&actor, school, id, decision, false)
            .await
            .is_err(),
        "old content fingerprint cannot approve an edited post even with the new revision"
    );
    let csrf_response=router.clone().oneshot(Request::builder().method("POST").uri(format!("/api/v1/schools/{school}/posts/{id}/moderation-decisions")).header("Cookie",format!("linjian_session={token}")).header("Content-Type","application/vnd.api+json").body(Body::from(json!({"data":{"type":"posts","attributes":{"revision":edited["revision"],"decision":"approved","review_digest":digest(&edited).unwrap()}}}).to_string())).unwrap()).await.unwrap();
    assert_eq!(csrf_response.status(), StatusCode::FORBIDDEN);
    let decision=serde_json::from_value(json!({"revision":edited["revision"],"decision":"approved","reason":"全文核验通过","review_digest":digest(&edited).unwrap()})).unwrap();
    app.community
        .reviews
        .moderate(&actor, school, id, decision, false)
        .await
        .unwrap();
    assert_eq!(
        app.community
            .reviews
            .review(&actor, school, id)
            .await
            .unwrap()
            .audit_status,
        "approved"
    );
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/schools/{school}/post-reviews"))
                .header("Cookie", format!("linjian_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let doc: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap()).unwrap();
    assert!(
        doc["data"].as_array().unwrap().is_empty(),
        "HTTP review list defaults to pending"
    );
    let current = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .school_detail(&actor, school)
        .await
        .unwrap();
    app.schools
        .update(
            &actor,
            school,
            json!({"status":"hidden","revision":current.revision}),
        )
        .await
        .unwrap();
    assert!(
        app.community
            .reviews
            .review(&actor, school, id)
            .await
            .is_err(),
        "even platform administrators cannot review a hidden community"
    );
    let response = router
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/schools/{school}/posts/{id}/review"))
                .header("Cookie", format!("linjian_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL; tools/test_database.py provisions one"]
async fn forum_migration_auth_and_outbox() {
    let url = std::env::var("LINJIAN_TEST_DATABASE_URL")
        .expect("isolated test URL required; no production fallback");
    let admin = PgPool::connect(&url).await.unwrap();
    let source_name = format!("forum_source_{}", Uuid::new_v4().simple());
    let target_name = format!("forum_target_{}", Uuid::new_v4().simple());
    let source = isolated(&admin, &source_name).await;
    let target = isolated(&admin, &target_name).await;
    database::migrate(&source).await.unwrap();
    database::migrate(&source).await.unwrap();
    database::migrate(&target).await.unwrap();
    let app = bootstrap::build_application(source.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, actor) = IdentityRepository(app.pool.clone())
        .session(
            root,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school = app
        .schools
        .create(
            &actor,
            "甲学校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse::<Uuid>()
        .unwrap();
    let other = app
        .schools
        .create(
            &actor,
            "乙学校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse::<Uuid>()
        .unwrap();
    let user = app
        .managed_accounts
        .bootstrap("member", "成员", "test-member-password", false)
        .await
        .unwrap();
    app.grant(&actor, school, user, "member").await.unwrap();
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'测试小程序成员') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile ON CONFLICT DO NOTHING")
        .bind(user)
        .execute(&source)
        .await
        .unwrap();
    let (_, member) = IdentityRepository(app.pool.clone())
        .session(user, linjian_api::business::SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert!(app.members(&member, school).await.is_err());
    assert!(
        app.community
            .posts
            .posts(&member, other, Default::default())
            .await
            .is_err()
    );
    let post = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO posts(created_via,id,school_id,author_id,title,content) VALUES('web',$1,$2,$3,'标题','正文')",
    )
    .bind(post)
    .bind(school)
    .bind(user)
    .execute(&source)
    .await
    .unwrap();
    let count =
        || sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox").fetch_one(&source);
    assert_eq!(count().await.unwrap(), 0, "pending content is not pushed");
    let mut tx = source.begin().await.unwrap();
    sqlx::query("UPDATE posts SET title='回滚标题' WHERE id=$1")
        .bind(post)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.rollback().await.unwrap();
    assert_eq!(
        count().await.unwrap(),
        0,
        "rolled-back content has no outbox event"
    );
    approve_post(&source, &actor, post).await;
    assert_eq!(count().await.unwrap(), 1);
    sqlx::query("UPDATE posts SET browse=browse+1 WHERE id=$1")
        .bind(post)
        .execute(&source)
        .await
        .unwrap();
    assert_eq!(count().await.unwrap(), 1, "browse updates must not forward");
    sqlx::query("UPDATE posts SET content='新正文',revision=revision+1 WHERE id=$1")
        .bind(post)
        .execute(&source)
        .await
        .unwrap();
    sqlx::query("UPDATE posts SET visibility='hidden' WHERE id=$1")
        .bind(post)
        .execute(&source)
        .await
        .unwrap();
    let events: Vec<Value> =
        sqlx::query_scalar("SELECT payload FROM forum_outbox ORDER BY sequence")
            .fetch_all(&source)
            .await
            .unwrap();
    assert_eq!(events.len(), 1);
    assert!(events.iter().all(|v| v["event_type"] == "content.upsert"));
    sqlx::query("UPDATE posts SET visibility='visible' WHERE id=$1")
        .bind(post)
        .execute(&source)
        .await
        .unwrap();
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(school)
        .execute(&source)
        .await
        .unwrap();
    linjian_api::outbox::north::local::delivery_worker::Worker::new(
        linjian_api::outbox::south::adapter::postgres::Repository(source.clone()),
    )
    .run_with(&linjian_api::outbox::south::adapter::delivery::HttpTransport)
    .await
    .unwrap();
    assert_eq!(
        count().await.unwrap(),
        1,
        "school disable does not send withdrawals"
    );
    // Both media stores, social content and permissions travel in the same verified snapshot.
    // Snapshot packages contain verified files, not removed BYTEA columns.
    let bytes = {
        let mut b = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 2)
            .write_to(&mut b, image::ImageFormat::Jpeg)
            .unwrap();
        b.into_inner()
    };
    let media_id = Uuid::new_v4();
    let files = linjian_api::media::south::adapter::filesystem::Files::default();
    files.write(media_id, bytes.clone()).await.unwrap();
    sqlx::query("INSERT INTO file_assets(id,school_id,owner_id,purpose,store_id,mime_type,size_bytes,width,height,sha256,upload_sha256,processing_version,state,idempotency_key,expires_at) VALUES($1,$2,$3,'post_image',$4,'image/jpeg',$5,2,2,$6,$6,'post_jpeg_v2','ready',$1,now()+interval '1 day')").bind(media_id).bind(school).bind(user).bind(files.store_id).bind(bytes.len() as i64).bind(linjian_api::media::south::adapter::filesystem::digest(&bytes)).execute(&source).await.unwrap();
    sqlx::query("INSERT INTO media_assets(id,school_id,owner_id,mime_type,size_bytes) VALUES($1,$2,$3,'image/jpeg',$4)").bind(media_id).bind(school).bind(user).bind(bytes.len() as i64).execute(&source).await.unwrap();
    let snapshot = migration::export(&source, &Default::default())
        .await
        .unwrap();
    assert!(!snapshot.tables.contains_key("sessions"));
    assert!(snapshot.tables.contains_key("forum_outbox"));
    let report = migration::import(&target, &snapshot, Some("fixture-app"), &Default::default())
        .await
        .unwrap();
    assert_eq!(report["history_enqueued"], false);
    let reexport = migration::export(&target, &Default::default())
        .await
        .unwrap();
    assert_eq!(snapshot.digest, reexport.digest);
    assert!(
        migration::import(&target, &snapshot, Some("fixture-app"), &Default::default())
            .await
            .is_err(),
        "nonempty target must not be overwritten"
    );
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&target)
        .await
        .unwrap();
    assert_eq!(outbox as usize, snapshot.tables["forum_outbox"].len());
    let session_count: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
        .fetch_one(&target)
        .await
        .unwrap();
    assert_eq!(session_count, 0);
    let target_app =
        bootstrap::build_application(target.clone(), admin_login_tests::options(&target).await);
    let captcha_id = admin_login_tests::captcha(&target, "http://localhost:5173").await;
    let (_, new_actor) = target_app
        .browser_sessions
        .login(
            linjian_api::identity::north::local::Login {
                username: "root".into(),
                password: "test-password-at-least-12".into(),
                captcha_id: Some(captcha_id),
                captcha_code: Some("A7K9".into()),
            },
            "http://localhost:5173",
            "test-peer",
        )
        .await
        .unwrap();
    assert!(new_actor.platform_admin);
    // HTTP session isolation, origin and CSRF are exercised against actual persistence.
    let router = linjian_api::http::app_router(target_app);
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/auth/session")
                .header("Cookie", format!("wekeeper_session={}", Uuid::new_v4()))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let captcha_id = admin_login_tests::captcha(&target, "http://localhost:5173").await;
    let response=router.clone().oneshot(Request::builder().method("POST").uri("/api/v1/auth/sessions").header("Origin","http://localhost:5173").header("Content-Type","application/vnd.api+json").body(Body::from(json!({"data":{"type":"sessions","attributes":{"username":"root","password":"test-password-at-least-12","captcha_id":captcha_id,"captcha_code":"A7K9"}}}).to_string())).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let cookie = response.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    assert!(cookie.starts_with("linjian_session="));
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 32768).await.unwrap()).unwrap();
    assert_eq!(body["data"]["type"], "sessions");
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/schools")
                .header("Cookie", &cookie)
                .header("Origin", "http://localhost:5173")
                .header("Content-Type", "application/vnd.api+json")
                .body(Body::from(
                    json!({"data":{"type":"schools","attributes":{"name":"跨站请求"}}}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    for path in [
        "/api/v1/platform/execution-devices",
        "/api/v1/schools/x/mobile-execution/shared-tasks",
        "/api/v1/schools/x/broadcast-tasks",
    ] {
        let response = router
            .clone()
            .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
    let tables:Vec<String>=sqlx::query_scalar("SELECT table_name::text FROM information_schema.tables WHERE table_schema=current_schema()").fetch_all(&target).await.unwrap();
    assert!(
        !tables.iter().any(|t| t.starts_with("mobile_")
            || t.starts_with("broadcast_")
            || t == "wecom_groups")
    );
    source.close().await;
    target.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "DROP SCHEMA {source_name} CASCADE"
    )))
    .execute(&admin)
    .await
    .unwrap();
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "DROP SCHEMA {target_name} CASCADE"
    )))
    .execute(&admin)
    .await
    .unwrap();
    admin.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn complete_source_messages_acceptance_leases_cancellation_and_school_scope() {
    use linjian_api::{
        content_publication::{
            domain::{Failure, Link, Preparation},
            north::local::worker::Worker as PreparationWorker,
            south::port::MiniappLinkProvider,
        },
        outbox::south::{
            adapter::postgres::Repository as DeliveryStore,
            port::{OutboxStore, ReceiptResult},
        },
    };
    struct NoLink;
    impl MiniappLinkProvider for NoLink {
        async fn generate(&self, _: &Preparation) -> Result<Link, Failure> {
            panic!("web messages do not call the link provider")
        }
    }
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let name = format!("forum_messages_{}", Uuid::new_v4().simple());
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
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &actor,
            "来源消息校",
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
            "另一校",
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
    let (connection, version, source) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO source_connections(id,name,source_id,origin,key_id,checked_at) VALUES($1,'test',$2,'https://keeper.example.com','test-key',now())").bind(connection).bind(source).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO source_connection_versions(id,connection_id,revision,source_id,origin) VALUES($1,$2,1,$3,'https://keeper.example.com')").bind(version).bind(connection).bind(source).execute(&pool).await.unwrap();
    sqlx::query("UPDATE source_active_configuration SET connection_id=$1")
        .bind(connection)
        .execute(&pool)
        .await
        .unwrap();
    let routes = linjian_api::source_access::south::adapter::postgres::Repository(pool.clone());
    let binding = |route: &str, active| linjian_api::source_access::north::local::BindingInput {
        route_id: route.into(),
        active,
    };
    routes
        .bind(&actor, school, connection, binding("route-a", true), 0, 1)
        .await
        .unwrap();
    let create =
        |text: &str| serde_json::from_value(json!({"title":"标题","content":text})).unwrap();
    let row = app
        .community
        .post_commands
        .post(
            &actor,
            school,
            None,
            create("之前有人说军训是 1.10 开始 训练的更多正文"),
        )
        .await
        .unwrap();
    let post: Uuid = row["id"].as_str().unwrap().parse().unwrap();
    approve_post(&pool, &actor, post).await;
    let preparation = PreparationWorker::new(
        linjian_api::content_publication::south::adapter::postgres::Repository(pool.clone()),
    );
    assert!(preparation.run_with(&NoLink).await.unwrap());
    let store = DeliveryStore(pool.clone());
    let first = store.claim().await.unwrap().unwrap();
    assert!(store.claim().await.unwrap().is_none());
    let body: Value = serde_json::from_str(&first.body).unwrap();
    assert_eq!(body["data"]["attributes"].as_object().unwrap().len(), 6);
    assert_eq!(
        body["data"]["attributes"]["content"],
        "之前有人说军训是 1.10 开始 训……"
    );
    assert_eq!(
        linjian_api::source_access::domain::digest(first.body.as_bytes()),
        first.body_sha256
    );
    assert!(store.detail(&actor, other, first.id).await.is_err());
    sqlx::query("UPDATE forum_outbox SET lease_until=now()-interval '1 second' WHERE id=$1")
        .bind(first.id)
        .execute(&pool)
        .await
        .unwrap();
    let second = store.claim().await.unwrap().unwrap();
    assert_eq!(second.id, first.id);
    assert_eq!(second.body, first.body);
    assert_ne!(second.token, first.token);
    let receipt_id = Uuid::new_v4();
    let receipt = || ReceiptResult {
        id: receipt_id,
        status: "received".into(),
        summary: json!({"event_id":first.id,"status":"received","received_at":chrono::Utc::now()}),
    };
    store.finish(&first, Ok(receipt())).await.unwrap();
    assert!(
        sqlx::query_scalar::<_, bool>("SELECT receipt_id IS NULL FROM forum_outbox WHERE id=$1")
            .bind(first.id)
            .fetch_one(&pool)
            .await
            .unwrap()
    );
    store.finish(&second, Ok(receipt())).await.unwrap();
    assert!(
        sqlx::query_scalar::<_, bool>(
            "SELECT delivery_state='accepted' FROM forum_outbox WHERE id=$1"
        )
        .bind(first.id)
        .fetch_one(&pool)
        .await
        .unwrap()
    );
    assert!(store.claim().await.unwrap().is_none());
    let detail = store.detail(&actor, school, first.id).await.unwrap();
    assert_eq!(detail["message"]["characters"], 20);
    assert_eq!(detail["recoverable"], false);
    assert!(
        !detail["receipt_summary"]
            .as_object()
            .unwrap()
            .contains_key("sending")
    );
    // A response lost after submission is retried with identical identity even after school shutdown.
    let row = app
        .community
        .post_commands
        .post(&actor, school, None, create("结果未知的消息"))
        .await
        .unwrap();
    approve_post(&pool, &actor, row["id"].as_str().unwrap().parse().unwrap()).await;
    preparation.run_with(&NoLink).await.unwrap();
    let uncertain = store.claim().await.unwrap().unwrap();
    store
        .finish(
            &uncertain,
            Err((
                linjian_api::source_access::domain::Fault("temporarily_unavailable"),
                0,
            )),
        )
        .await
        .unwrap();
    // A never-delivered pending event is cancelled on route change, without replaying accepted posts.
    let row = app
        .community
        .post_commands
        .post(&actor, school, None, create("取消这一条"))
        .await
        .unwrap();
    let pending_post: Uuid = row["id"].as_str().unwrap().parse().unwrap();
    approve_post(&pool, &actor, pending_post).await;
    routes
        .bind(&actor, school, connection, binding("route-b", true), 1, 1)
        .await
        .unwrap();
    assert!(
        sqlx::query_scalar::<_, bool>(
            "SELECT delivery_state='cancelled' FROM forum_outbox WHERE post_id=$1"
        )
        .bind(pending_post)
        .fetch_one(&pool)
        .await
        .unwrap()
    );
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE forum_outbox SET next_attempt_at=now() WHERE id=$1")
        .bind(uncertain.id)
        .execute(&pool)
        .await
        .unwrap();
    // No new delivery starts after the school becomes unavailable, including retries.
    assert!(store.claim().await.unwrap().is_none());
    let frozen: String = sqlx::query_scalar("SELECT request_body FROM forum_outbox WHERE id=$1")
        .bind(uncertain.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(frozen, uncertain.body);
    assert!(!sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM forum_outbox WHERE payload->>'event_type'<>'content.upsert')").fetch_one(&pool).await.unwrap());
    assert!(
        sqlx::query("UPDATE forum_outbox SET request_body='tampered' WHERE id=$1")
            .bind(first.id)
            .execute(&pool)
            .await
            .is_err()
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn reviewed_miniapp_publication_freezing_and_fencing() {
    use linjian_api::content_publication::{
        domain::{Failure, Link, Policy},
        south::{adapter::postgres::Repository, port::PreparationStore},
    };
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let name = format!("forum_publication_{}", Uuid::new_v4().simple());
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
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &actor,
            "发布测试校",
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
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'测试小程序成员') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile ON CONFLICT DO NOTHING")
        .bind(root)
        .execute(&pool)
        .await
        .unwrap();
    phone_bindings_tests::verify_fixture_phone(&pool, root).await;
    app.grant(&actor, school, root, "member").await.unwrap();
    let (_, mini) = IdentityRepository(app.pool.clone())
        .session(root, linjian_api::business::SessionKind::Miniapp, None)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE schools SET config=config||'{\"post_audit_mode\":\"manual\"}'::jsonb WHERE id=$1",
    )
    .bind(school)
    .execute(&pool)
    .await
    .unwrap();
    let connection = Uuid::new_v4();
    let version = Uuid::new_v4();
    let source = Uuid::new_v4();
    sqlx::query("INSERT INTO source_connections(id,name,source_id,origin,key_id,checked_at) VALUES($1,'test',$2,'https://keeper.example.com','test-key',now())").bind(connection).bind(source).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO source_connection_versions(id,connection_id,revision,source_id,origin) VALUES($1,$2,1,$3,'https://keeper.example.com')").bind(version).bind(connection).bind(source).execute(&pool).await.unwrap();
    sqlx::query("UPDATE source_active_configuration SET connection_id=$1")
        .bind(connection)
        .execute(&pool)
        .await
        .unwrap();
    linjian_api::source_access::south::adapter::postgres::Repository(pool.clone())
        .bind(
            &actor,
            school,
            connection,
            linjian_api::source_access::north::local::BindingInput {
                route_id: "route-a".into(),
                active: true,
            },
            0,
            1,
        )
        .await
        .unwrap();
    let create = || {
        serde_json::from_value(
            json!({"title":"","content":" 第一行\n 第二行 😀 ","image_asset_ids":[],"tags":[]}),
        )
        .unwrap()
    };
    assert!(
        serde_json::from_value::<linjian_api::community::domain::PostInput>(
            json!({"title":"伪造","content":"正文","source_projection":"legacy_full_v2"})
        )
        .is_err()
    );
    let pending = app
        .community
        .post_commands
        .post(&mini, school, None, create())
        .await
        .unwrap();
    let post: Uuid = pending["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(
        pending["audit_status"], "pending",
        "manual policy must require human review"
    );
    assert_eq!(pending["created_via"], "miniapp");
    let store = Repository(pool.clone());
    assert!(
        app.community
            .reviews
            .review(&mini, school, post)
            .await
            .is_err()
    );
    let stale =
        json!({"decision":"approved","reason":"人工审核","revision":1,"review_digest":"stale"});
    assert!(
        app.community
            .reviews
            .moderate(
                &actor,
                school,
                post,
                serde_json::from_value(stale).unwrap(),
                false
            )
            .await
            .is_err()
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_publication_snapshots")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    let decision = |row: &Value| {
        serde_json::from_value(json!({"decision":"approved","reason":"人工审核","revision":row["revision"],"review_digest":linjian_api::community::domain::review::digest(row).unwrap()})).unwrap()
    };
    assert!(
        app.community
            .reviews
            .moderate(&mini, school, post, decision(&pending), false)
            .await
            .is_err()
    );
    let mut approved = app
        .community
        .reviews
        .moderate(&actor, school, post, decision(&pending), false)
        .await
        .unwrap();
    let event: Uuid = sqlx::query_scalar("SELECT id FROM forum_outbox WHERE post_id=$1")
        .bind(post)
        .fetch_one(&pool)
        .await
        .unwrap();
    let intent: Value = sqlx::query_scalar("SELECT to_jsonb(o) FROM forum_outbox o WHERE id=$1")
        .bind(event)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(intent["delivery_state"], "preparing_content");
    assert!(intent["request_body"].is_null());
    assert!(intent["payload"]["content"].is_null());
    let delivery_store = linjian_api::outbox::south::adapter::postgres::Repository(pool.clone());
    let detail = delivery_store.detail(&actor, school, event).await.unwrap();
    assert_eq!(detail["preparation"]["state"], "pending");
    assert_eq!(detail["publication"]["link_type"], "short_link");
    assert!(detail["publication"]["link"].is_null());
    app.community
        .reviews
        .moderate(&actor, school, post, decision(&approved), false)
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_publication_snapshots")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1,
        "repeat approval is idempotent"
    );
    let policy = Policy::parse(
        "test-app".into(),
        "short_link".into(),
        "false",
        "30",
        "86400",
    )
    .unwrap();
    sqlx::query("UPDATE forum_publication_preparations SET resolved_policy=$2 WHERE event_id=$1")
        .bind(event)
        .bind(json!(policy))
        .execute(&pool)
        .await
        .unwrap();
    let work = store.claim().await.unwrap().unwrap();
    assert_eq!(work.title, "");
    assert_eq!(
        linjian_api::content_publication::domain::page_title(&work.title, &work.content),
        "第一行 第二行 😀"
    );
    assert!(
        store.claim().await.unwrap().is_none(),
        "one live preparation lease"
    );
    store
        .finish(&work, Err(Failure::blocked("permission_denied")))
        .await
        .unwrap();
    assert!(
        sqlx::query_scalar::<_, bool>("SELECT request_body IS NULL FROM forum_outbox WHERE id=$1")
            .bind(event)
            .fetch_one(&pool)
            .await
            .unwrap()
    );
    let revision: i64 =
        sqlx::query_scalar("SELECT revision FROM forum_publication_preparations WHERE event_id=$1")
            .bind(event)
            .fetch_one(&pool)
            .await
            .unwrap();
    store
        .retry(
            &actor,
            school,
            event,
            linjian_api::content_publication::domain::Retry {
                reason: "权限已开通".into(),
                revision,
            },
        )
        .await
        .unwrap();
    let expired = store.claim().await.unwrap().unwrap();
    sqlx::query("UPDATE forum_publication_preparations SET lease_until=now()-interval '1 second' WHERE event_id=$1").bind(event).execute(&pool).await.unwrap();
    let work = store.claim().await.unwrap().unwrap();
    assert_ne!(expired.token, work.token);
    let link = Link {
        value: "#小程序://Linjian/发布测试".into(),
        generated_at: chrono::Utc::now(),
        expires_at: Some(chrono::Utc::now() + chrono::Duration::days(30)),
    };
    store.finish(&expired, Ok(link.clone())).await.unwrap();
    assert!(
        sqlx::query_scalar::<_, bool>("SELECT request_body IS NULL FROM forum_outbox WHERE id=$1")
            .bind(event)
            .fetch_one(&pool)
            .await
            .unwrap(),
        "an expired lease cannot freeze bytes after reclamation"
    );
    store.finish(&work, Ok(link.clone())).await.unwrap();
    let frozen: String = sqlx::query_scalar("SELECT request_body FROM forum_outbox WHERE id=$1")
        .bind(event)
        .fetch_one(&pool)
        .await
        .unwrap();
    let body: Value = serde_json::from_str(&frozen).unwrap();
    assert_eq!(
        body["data"]["attributes"]["content"],
        "第一行 第二行 😀\n#小程序://Linjian/发布测试"
    );
    assert!(body["data"]["attributes"].get("detail_url").is_none());
    store
        .finish(
            &work,
            Ok(Link {
                value: "#小程序://changed".into(),
                ..link.clone()
            }),
        )
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT request_body FROM forum_outbox WHERE id=$1")
            .bind(event)
            .fetch_one(&pool)
            .await
            .unwrap(),
        frozen,
        "late results cannot replace frozen bytes"
    );
    let before: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    app.community
        .posts
        .detail(&mini, school, post)
        .await
        .unwrap();
    app.community
        .interaction
        .react(&mini, school, post, "like", true)
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        before,
        "interactions do not push"
    );
    let pinned = app
        .community
        .post_management
        .management_pin(
            &actor,
            school,
            post,
            linjian_api::community::domain::post_management::PinPostInput {
                revision: approved["revision"].as_i64().unwrap(),
                is_top: true,
            },
        )
        .await
        .unwrap();
    assert_eq!(
        app.community
            .posts
            .detail(&mini, school, post)
            .await
            .unwrap()["is_top"],
        true
    );
    let summaries = app
        .community
        .posts
        .post_summaries(&mini, school, Default::default())
        .await
        .unwrap();
    assert_eq!(summaries[0]["id"], post.to_string());
    assert_eq!(summaries[0]["is_top"], true);
    let unpinned = app
        .community
        .post_management
        .management_pin(
            &actor,
            school,
            post,
            linjian_api::community::domain::post_management::PinPostInput {
                revision: pinned.post.revision,
                is_top: false,
            },
        )
        .await
        .unwrap();
    assert_eq!(
        app.community
            .posts
            .detail(&mini, school, post)
            .await
            .unwrap()["is_top"],
        false
    );
    assert_eq!(unpinned.post.audit_status, "approved");
    assert_eq!(
        unpinned.post.content_revision,
        approved["content_revision"].as_i64().unwrap()
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        before,
        "pinning reviewed, published content must not push"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_publication_snapshots")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );
    approved["revision"] = json!(unpinned.post.revision);
    let edited = app
        .community
        .post_commands
        .post(
            &mini,
            school,
            Some(post),
            serde_json::from_value(
                json!({"title":"审核标题","content":"新版本正文","revision":approved["revision"]}),
            )
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(edited["audit_status"], "pending");
    assert!(edited["approved_snapshot_id"].is_null());
    assert!(
        sqlx::query_scalar::<_, bool>(
            "SELECT delivery_state='cancelled' FROM forum_outbox WHERE id=$1"
        )
        .bind(event)
        .fetch_one(&pool)
        .await
        .unwrap()
    );
    let approved2 = app
        .community
        .reviews
        .moderate(&actor, school, post, decision(&edited), false)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE forum_publication_preparations SET resolved_policy=$1 WHERE state='pending'",
    )
    .bind(json!(policy))
    .execute(&pool)
    .await
    .unwrap();
    let late = store.claim().await.unwrap().unwrap();
    app.community.post_commands.post(&mini,school,Some(post),serde_json::from_value(json!({"title":"再次修改","content":"编辑发生在链接生成期间","revision":approved2["revision"]})).unwrap()).await.unwrap();
    store.finish(&late, Ok(link.clone())).await.unwrap();
    let obsolete: Value = sqlx::query_scalar("SELECT to_jsonb(o) FROM forum_outbox o WHERE id=$1")
        .bind(late.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(obsolete["delivery_state"], "cancelled");
    assert!(obsolete["request_body"].is_null());
    // Stopping the school fences an in-progress generation even before reconciliation runs.
    let row: Value = sqlx::query_scalar("SELECT linjian_post_document(p) FROM posts p WHERE id=$1")
        .bind(post)
        .fetch_one(&pool)
        .await
        .unwrap();
    app.community
        .reviews
        .moderate(&actor, school, post, decision(&row), false)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE forum_publication_preparations SET resolved_policy=$1 WHERE state='pending'",
    )
    .bind(json!(policy))
    .execute(&pool)
    .await
    .unwrap();
    let stopped = store.claim().await.unwrap().unwrap();
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    store.finish(&stopped, Ok(link)).await.unwrap();
    assert!(
        sqlx::query_scalar::<_, bool>("SELECT request_body IS NULL FROM forum_outbox WHERE id=$1")
            .bind(stopped.id)
            .fetch_one(&pool)
            .await
            .unwrap()
    );
    assert!(
        sqlx::query_scalar::<_, bool>(
            "SELECT delivery_state='cancelled' FROM forum_outbox WHERE id=$1"
        )
        .bind(stopped.id)
        .fetch_one(&pool)
        .await
        .unwrap()
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn timed_miniapp_bans_expire_and_revoke_their_registration_restriction() {
    use linjian_api::{
        business::{Error, SessionKind},
        identity::south::adapter::postgres::lifecycle::registration_allowed,
        miniapp_users::{
            domain::*,
            north::local::register,
            south::{adapter::postgres::Repository, port::ProfileStore},
        },
    };
    let admin = PgPool::connect(&std::env::var("LINJIAN_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    let name = format!("timed_ban_{}", Uuid::new_v4().simple());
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
    let repo = Repository(pool.clone());
    let id = register(&repo, "timed-app", "timed-openid").await.unwrap();
    let (old_token, _) = IdentityRepository(app.pool.clone())
        .session(id, SessionKind::Miniapp, None)
        .await
        .unwrap();
    let ban = |revision| StatusInput {
        status: "banned".into(),
        reason: "违规封禁".into(),
        revision,
        operation: Some(BanOperation::Ban),
        ban_id: None,
        duration_seconds: Some(259_200),
        ban_expires_at: None,
    };
    repo.status(&actor, None, id, ban(repo.own(id).await.unwrap().revision))
        .await
        .unwrap();
    let banned = repo.detail(&actor, None, id).await.unwrap();
    let ban_id = banned.ban_id.unwrap();
    let expiry = banned.ban_expires_at.unwrap();
    assert_eq!(banned.status, "banned");
    assert!(
        matches!(IdentityRepository(app.pool.clone()).session(id, SessionKind::Miniapp, None).await, Err(Error::MiniappBannedUntil(value)) if value == expiry)
    );
    let mut connection = pool.acquire().await.unwrap();
    assert!(matches!(
        registration_allowed(&mut connection, "timed-app", "timed-openid").await,
        Err(Error::Policy("registration_blocked"))
    ));
    drop(connection);
    let adjust = || StatusInput {
        status: "banned".into(),
        reason: "缩短封禁".into(),
        revision: banned.revision,
        operation: Some(BanOperation::Adjust),
        ban_id: Some(ban_id),
        duration_seconds: None,
        ban_expires_at: Some(expiry - chrono::TimeDelta::days(1)),
    };
    repo.status(&actor, None, id, adjust()).await.unwrap();
    assert!(matches!(
        repo.status(&actor, None, id, adjust()).await,
        Err(Error::Conflict)
    ));
    let adjusted = repo.detail(&actor, None, id).await.unwrap();
    assert_eq!(adjusted.history.unwrap()[0]["operation"], "adjust");
    let block_expiry: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT expires_at FROM miniapp_registration_blocks WHERE ban_id=$1")
            .bind(ban_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(Some(block_expiry), adjusted.ban_expires_at);
    let unban = |revision, ban_id| StatusInput {
        status: "normal".into(),
        reason: "解除封禁".into(),
        revision,
        operation: Some(BanOperation::Unban),
        ban_id: Some(ban_id),
        duration_seconds: None,
        ban_expires_at: None,
    };
    repo.status(&actor, None, id, unban(adjusted.revision, ban_id))
        .await
        .unwrap();
    let mut connection = pool.acquire().await.unwrap();
    registration_allowed(&mut connection, "timed-app", "timed-openid")
        .await
        .unwrap();
    drop(connection);
    repo.status(&actor, None, id, ban(repo.own(id).await.unwrap().revision))
        .await
        .unwrap();
    let current = repo.own(id).await.unwrap();
    let current_ban = current.ban_id.unwrap();
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("UPDATE miniapp_users SET ban_expires_at=now() WHERE account_id=$1")
        .bind(id)
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("UPDATE miniapp_registration_blocks SET expires_at=now() WHERE ban_id=$1")
        .bind(current_ban)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert!(matches!(
        repo.status(&actor, None, id, unban(current.revision, current_ban))
            .await,
        Err(Error::Conflict)
    ));
    let normal = repo
        .list(
            &actor,
            None,
            &Query {
                status: Some("normal".into()),
                ..Query::default()
            },
        )
        .await
        .unwrap();
    assert!(
        normal
            .iter()
            .any(|user| user.id == id && user.ban_expires_at.is_none())
    );
    assert!(
        app.request_auth
            .authenticate(&old_token, SessionKind::Miniapp)
            .await
            .is_err()
    );
    assert!(
        IdentityRepository(app.pool.clone())
            .session(id, SessionKind::Miniapp, None)
            .await
            .is_ok()
    );
    let mut connection = pool.acquire().await.unwrap();
    registration_allowed(&mut connection, "timed-app", "timed-openid")
        .await
        .unwrap();
    let boundary: (String, String) = sqlx::query_as("SELECT linjian_miniapp_status('banned',now(),now()),linjian_registration_block_status('active',now(),now())").fetch_one(&mut *connection).await.unwrap();
    assert_eq!(boundary, ("normal".into(), "expired".into()));
    drop(connection);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn miniapp_users_registration_school_scope_and_ban() {
    use linjian_api::miniapp_users::{
        domain::*,
        north::local::register,
        south::{adapter::postgres::Repository, port::ProfileStore},
    };
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let name = format!("miniapp_users_{}", Uuid::new_v4().simple());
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
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(&actor, "甲校", 23.1, 113.3, ["广东省", "广州市", "天河区"])
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let other: Uuid = app
        .schools
        .create(&actor, "乙校", 23.1, 113.3, ["广东省", "广州市", "天河区"])
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let repo = Repository(pool.clone());
    let (one, two) = tokio::join!(
        register(&repo, "app-a", "openid-a"),
        register(&repo, "app-a", "openid-a")
    );
    let id = one.unwrap();
    assert_eq!(id, two.unwrap());
    let different = register(&repo, "app-b", "openid-a").await.unwrap();
    assert_ne!(id, different);
    assert_eq!(
        repo.list(&actor, None, &Query::default())
            .await
            .unwrap()
            .len(),
        2,
        "backend accounts are not miniapp users"
    );
    assert_eq!(
        app.managed_accounts.list(&actor).await.unwrap().len(),
        1,
        "pure miniapp users are not backend login accounts"
    );
    assert!(
        app.managed_accounts
            .reset(&actor, id, "test-reset-password-long")
            .await
            .is_err(),
        "cannot provision a backend password for a pure miniapp user"
    );
    let (token, mini) = IdentityRepository(app.pool.clone())
        .session(id, linjian_api::business::SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert!(!mini.platform_admin);
    assert!(mini.platform().is_err());
    app.school_member_binding.bind(&mini, school).await.unwrap();
    let mini = app
        .request_auth
        .authenticate(&token, linjian_api::business::SessionKind::Miniapp)
        .await
        .unwrap();
    let own = repo.own(id).await.unwrap();
    assert_eq!(own.school_id, Some(school));
    assert_eq!(own.status, "normal");
    assert_eq!(own.post_count, 0);
    assert!(repo.detail(&actor, Some(other), id).await.is_err());
    assert!(
        repo.list(&mini, Some(school), &Query::default())
            .await
            .is_err()
    );
    let profile = repo
        .profile(
            &mini,
            ProfileInput {
                nickname: "小程序昵称".into(),
                avatar_asset_id: None,
                default_avatar_key: None,
                revision: own.revision,
            },
        )
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT display_name FROM accounts WHERE id=$1")
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap(),
        own.nickname,
        "miniapp nickname is independent"
    );
    let profile = repo
        .mobile(
            &mini,
            id,
            MobileInput {
                mobile: "13800138000".into(),
                revision: profile.revision,
                reason: None,
            },
            false,
        )
        .await
        .unwrap();
    assert!(
        repo.mobile(
            &mini,
            id,
            MobileInput {
                mobile: "13800138001".into(),
                revision: profile.revision,
                reason: None
            },
            false
        )
        .await
        .is_err()
    );
    let again = repo
        .mobile(
            &mini,
            id,
            MobileInput {
                mobile: "13800138000".into(),
                revision: profile.revision - 1,
                reason: None,
            },
            false,
        )
        .await
        .unwrap();
    assert_eq!(again.revision, profile.revision);
    let mut image = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2, 2)
        .write_to(&mut image, image::ImageFormat::Png)
        .unwrap();
    let png = image.into_inner();
    let asset = repo
        .upload(&mini, png.clone(), Default::default())
        .await
        .unwrap();
    let profile = repo
        .profile(
            &mini,
            ProfileInput {
                nickname: "小程序昵称".into(),
                avatar_asset_id: Some(asset),
                default_avatar_key: None,
                revision: profile.revision,
            },
        )
        .await
        .unwrap();
    let (_, outsider) = IdentityRepository(app.pool.clone())
        .session(different, linjian_api::business::SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert!(
        repo.avatar(&outsider, asset, Default::default())
            .await
            .is_err()
    );
    assert!(
        repo.profile(
            &outsider,
            ProfileInput {
                nickname: "偷头像".into(),
                avatar_asset_id: Some(asset),
                default_avatar_key: None,
                revision: 1
            }
        )
        .await
        .is_err()
    );
    assert!(repo.avatar(&actor, asset, Default::default()).await.is_ok());
    for (title, status, visibility) in [
        ("待审", "pending", "visible"),
        ("通过", "approved", "visible"),
        ("拒绝", "rejected", "hidden"),
        ("删除", "approved", "deleted"),
    ] {
        let post = Uuid::new_v4();
        sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content,audit_status,visibility) VALUES('web',$1,$2,$3,$4,'统计正文',$5,'visible')").bind(post).bind(school).bind(id).bind(title).bind(if status=="approved" {"pending"} else {status}).execute(&pool).await.unwrap();
        if status == "approved" {
            approve_post(&pool, &actor, post).await;
        }
        sqlx::query("UPDATE posts SET visibility=$2 WHERE id=$1")
            .bind(post)
            .bind(visibility)
            .execute(&pool)
            .await
            .unwrap();
    }
    let count = repo.own(id).await.unwrap();
    assert_eq!(count.post_count, 3);
    let manager_id = app
        .managed_accounts
        .bootstrap(
            "school-admin",
            "学校管理员",
            "test-password-at-least-12",
            false,
        )
        .await
        .unwrap();
    app.grant(&actor, school, manager_id, "admin")
        .await
        .unwrap();
    let (_, manager) = IdentityRepository(app.pool.clone())
        .session(
            manager_id,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let sorted = repo
        .list(
            &manager,
            Some(school),
            &Query {
                sort: Some("-post_count".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(sorted[0].post_count, 3);
    phone_bindings_tests::verify_fixture_phone(&pool, id).await;
    let visible:Uuid=sqlx::query_scalar("SELECT id FROM posts WHERE author_id=$1 AND audit_status='approved' AND visibility='visible' LIMIT 1").bind(id).fetch_one(&pool).await.unwrap();
    let comment = app
        .community
        .comments
        .comment(
            &mini,
            school,
            visible,
            serde_json::from_value(json!({"content":"论坛评论回归","parent_id":null})).unwrap(),
        )
        .await
        .unwrap();
    app.community
        .comments
        .delete_comment(
            &mini,
            school,
            comment["id"].as_str().unwrap().parse().unwrap(),
            1,
        )
        .await
        .unwrap();
    app.community
        .interaction
        .follow(&mini, school, manager_id, true)
        .await
        .unwrap();
    app.community
        .interaction
        .follow(&mini, school, manager_id, false)
        .await
        .unwrap();
    app.community
        .cases
        .case(
            &mini,
            school,
            serde_json::from_value(json!({"kind":"report","post_id":visible,"content":"举报回归"}))
                .unwrap(),
        )
        .await
        .unwrap();
    let before: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    repo.status(
        &manager,
        Some(school),
        id,
        StatusInput {
            status: "banned".into(),
            reason: "违反学校规则".into(),
            revision: profile.revision,
            operation: None,
            ban_id: None,
            duration_seconds: None,
            ban_expires_at: None,
        },
    )
    .await
    .unwrap();
    assert!(
        app.request_auth
            .authenticate(&token, linjian_api::business::SessionKind::Miniapp)
            .await
            .is_err()
    );
    assert!(matches!(
        IdentityRepository(app.pool.clone())
            .session(id, linjian_api::business::SessionKind::Miniapp, None)
            .await,
        Err(linjian_api::business::Error::MiniappBanned)
    ));
    assert_eq!(
        register(&repo, "app-a", "openid-a").await.unwrap(),
        id,
        "banned registration cannot create a replacement user"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        before,
        "user state does not push content"
    );
    assert!(
        matches!(
            app.community
                .interaction
                .follow(&mini, school, manager_id, true)
                .await,
            Err(linjian_api::business::Error::MiniappBanned)
        ),
        "a previously authenticated actor cannot write after a ban"
    );
    let banned = repo.own(id).await.unwrap();
    repo.school(
        &actor,
        id,
        SchoolInput {
            school_id: other,
            reason: "纠正归属".into(),
            revision: banned.revision,
        },
    )
    .await
    .unwrap();
    assert!(repo.detail(&manager, Some(school), id).await.is_err());
    let moved = repo.own(id).await.unwrap();
    assert_eq!(moved.status, "banned");
    assert_eq!(moved.post_count, 0);
    repo.status(
        &actor,
        None,
        id,
        StatusInput {
            status: "normal".into(),
            reason: "验证旧会话".into(),
            revision: moved.revision,
            operation: None,
            ban_id: None,
            duration_seconds: None,
            ban_expires_at: None,
        },
    )
    .await
    .unwrap();
    assert!(
        matches!(
            repo.upload(&mini, png.clone(), Default::default()).await,
            Err(linjian_api::business::Error::Unauthorized)
        ),
        "a revoked actor cannot upload after unban"
    );
    let moved = repo.own(id).await.unwrap();

    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM posts WHERE author_id=$1 AND school_id=$2"
        )
        .bind(id)
        .bind(school)
        .fetch_one(&pool)
        .await
        .unwrap(),
        4,
        "moving user must not move historical posts"
    );
    repo.status(
        &actor,
        None,
        id,
        StatusInput {
            status: "normal".into(),
            reason: "复核解封".into(),
            revision: moved.revision,
            operation: None,
            ban_id: None,
            duration_seconds: None,
            ban_expires_at: None,
        },
    )
    .await
    .unwrap();
    assert!(
        app.request_auth
            .authenticate(&token, linjian_api::business::SessionKind::Miniapp)
            .await
            .is_err()
    );
    let (fresh, _) = IdentityRepository(app.pool.clone())
        .session(id, linjian_api::business::SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert!(
        app.request_auth
            .authenticate(&fresh, linjian_api::business::SessionKind::Miniapp)
            .await
            .is_ok()
    );
    // A dual identity retains browser privileges while miniapp never inherits them.
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'管理员的小程序身份') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile ON CONFLICT DO NOTHING")
        .bind(root)
        .execute(&pool)
        .await
        .unwrap();
    app.grant(&actor, other, root, "admin").await.unwrap();
    let (root_token, root_mini) = IdentityRepository(app.pool.clone())
        .session(root, linjian_api::business::SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert!(!root_mini.can(other, "admin"));
    assert!(app.managed_accounts.list(&root_mini).await.is_err());
    let (browser_token, root_browser) = IdentityRepository(app.pool.clone())
        .session(
            root,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let race = repo.own(root).await.unwrap();
    let identity = IdentityRepository(app.pool.clone());
    let issue = identity.session(root, linjian_api::business::SessionKind::Miniapp, None);
    let ban = repo.status(
        &actor,
        None,
        root,
        StatusInput {
            status: "banned".into(),
            reason: "并发封禁".into(),
            revision: race.revision,
            operation: None,
            ban_id: None,
            duration_seconds: None,
            ban_expires_at: None,
        },
    );
    let (issued, result) = tokio::join!(issue, ban);
    result.unwrap();
    if let Ok((raced, _)) = issued {
        assert!(
            app.request_auth
                .authenticate(&raced, linjian_api::business::SessionKind::Miniapp)
                .await
                .is_err()
        )
    }
    assert!(
        app.request_auth
            .authenticate(&root_token, linjian_api::business::SessionKind::Miniapp)
            .await
            .is_err()
    );
    assert!(
        app.request_auth
            .authenticate(
                &browser_token,
                linjian_api::business::SessionKind::AdminBrowser
            )
            .await
            .is_ok(),
        "miniapp ban preserves browser sessions"
    );
    assert!(root_browser.platform().is_ok());
    let audits: Vec<Value> =
        sqlx::query_scalar("SELECT detail FROM audit_events WHERE action='miniapp_user.mobile'")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert!(
        !serde_json::to_string(&audits)
            .unwrap()
            .contains("13800138000")
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn school_profiles_visibility_artwork_and_transactions() {
    use linjian_api::{
        business::{Error, Page},
        schools::{domain::profile::SchoolQuery, south::adapter::postgres::Repository},
    };
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("school_profiles_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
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
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let resource_operations =
        linjian_api::schools::north::artwork::Service(Repository(pool.clone()));
    let repo = Repository(pool.clone());
    let school=repo.save_school(&actor,None,json!({"name":"示例大学","short_name":"示大","province":"广东省","city":"广州市","area":"天河区","latitude":0,"longitude":0,"theme_primary":"#abc"})).await.unwrap();
    let id = school.id;
    assert_eq!(school.theme_primary, "#AABBCC");
    assert_eq!(school.status, "normal");
    assert_eq!(school.latitude, 0.0);
    let other = repo
        .save_school(
            &actor,
            None,
            json!({"name":"另一学校","latitude":23.1,"longitude":113.3,"province":"广东省","city":"广州市","area":"天河区"}),
        )
        .await
        .unwrap();
    for invalid in [
        json!({"name":"校","latitude":1}),
        json!({"name":"校","longitude":180.1,"latitude":0}),
        json!({"name":"校","active":true}),
        json!({"name":"校","theme_primary":"var(--color)"}),
    ] {
        assert!(repo.save_school(&actor, None, invalid).await.is_err());
    }
    let manager_id = app
        .managed_accounts
        .bootstrap("manager", "校管", "test-password-at-least-12", false)
        .await
        .unwrap();
    app.grant(&actor, id, manager_id, "admin").await.unwrap();
    let (_, manager) = IdentityRepository(app.pool.clone())
        .session(
            manager_id,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let operator_id = app
        .managed_accounts
        .bootstrap("operator", "操作员", "test-password-at-least-12", false)
        .await
        .unwrap();
    app.grant(&actor, id, operator_id, "operator")
        .await
        .unwrap();
    let (_, operator) = IdentityRepository(app.pool.clone())
        .session(
            operator_id,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    assert!(
        repo.save_school(&operator, Some(id), json!({"name":"越权","revision":1}))
            .await
            .is_err()
    );
    assert!(
        repo.save_school(&manager, Some(id), json!({"status":"hidden","revision":1}))
            .await
            .is_err()
    );
    assert!(
        repo.save_school(
            &manager,
            Some(other.id),
            json!({"name":"跨校","revision":1})
        )
        .await
        .is_err()
    );
    let mini_id = linjian_api::miniapp_users::north::local::register(
        &linjian_api::miniapp_users::south::adapter::postgres::Repository(pool.clone()),
        "school-app",
        "school-openid",
    )
    .await
    .unwrap();
    let (mini_token, mini) = IdentityRepository(app.pool.clone())
        .session(mini_id, linjian_api::business::SessionKind::Miniapp, None)
        .await
        .unwrap();
    let directory = repo
        .search_schools(
            &mini,
            &SchoolQuery {
                search: Some("示大".into()),
                ..Default::default()
            },
            false,
        )
        .await
        .unwrap();
    assert_eq!(directory.len(), 1);
    assert!(directory[0].get("config").is_none());
    assert!(directory[0].get("logo_asset_id").is_none());
    let mut image = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2, 2)
        .write_to(&mut image, image::ImageFormat::Png)
        .unwrap();
    let bytes = image.into_inner();
    let image = resource_operations
        .upload_scoped(
            &actor,
            Some(id),
            bytes.clone(),
            Default::default(),
            "school.profile.update",
        )
        .await
        .unwrap();
    let asset: Uuid = image["id"].as_str().unwrap().parse().unwrap();
    assert!(
        repo.save_school(
            &actor,
            Some(other.id),
            json!({"logo_asset_id":asset,"revision":1})
        )
        .await
        .is_err()
    );
    let school=repo.save_school(&manager,Some(id),json!({"logo_asset_id":asset,"header_bg_asset_id":asset,"revision":1,"config":{"post_audit_mode":"manual"}})).await.unwrap();
    assert_eq!(school.short_name, "示大");
    assert_eq!(school.revision, 2);
    assert_eq!(
        repo.branding(id, "logo", Default::default())
            .await
            .unwrap()
            .1,
        bytes
    );
    assert!(matches!(
        repo.save_school(&manager, Some(id), json!({"name":"旧修订","revision":1}))
            .await,
        Err(Error::Conflict)
    ));
    sqlx::query("UPDATE operational_media SET created_at=now()-interval '8 days' WHERE id=$1")
        .bind(asset)
        .execute(&pool)
        .await
        .unwrap();
    app.media.0.cleanup().await.unwrap();
    assert!(
        repo.branding(id, "header", Default::default())
            .await
            .is_ok()
    );
    app.school_member_binding.bind(&mini, id).await.unwrap();
    let mini = app
        .request_auth
        .authenticate(&mini_token, linjian_api::business::SessionKind::Miniapp)
        .await
        .unwrap();
    // Establish a real source route and already published content, without contacting an upstream.
    let c = Uuid::new_v4();
    let cv = Uuid::new_v4();
    let source = Uuid::new_v4();
    sqlx::query("INSERT INTO source_connections(id,name,source_id,origin,key_id,checked_at) VALUES($1,'test',$2,'https://keeper.example.com','test-key',now())").bind(c).bind(source).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO source_connection_versions(id,connection_id,revision,source_id,origin) VALUES($1,$2,1,$3,'https://keeper.example.com')").bind(cv).bind(c).bind(source).execute(&pool).await.unwrap();
    sqlx::query("UPDATE source_active_configuration SET connection_id=$1")
        .bind(c)
        .execute(&pool)
        .await
        .unwrap();
    linjian_api::source_access::south::adapter::postgres::Repository(pool.clone())
        .bind(
            &actor,
            id,
            c,
            linjian_api::source_access::north::local::BindingInput {
                route_id: "school-route".into(),
                active: true,
            },
            0,
            1,
        )
        .await
        .unwrap();
    let post = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO posts(created_via,id,school_id,author_id,title,content) VALUES('web',$1,$2,$3,'标题','正文')",
    )
    .bind(post)
    .bind(id)
    .bind(root)
    .execute(&pool)
    .await
    .unwrap();
    approve_post(&pool, &actor, post).await;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    let school = repo
        .save_school(
            &manager,
            Some(id),
            json!({"name":"学校新名称","theme_secondary":"#123456","revision":2}),
        )
        .await
        .unwrap();
    assert_eq!(school.logo_asset_id, Some(asset));
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        count
    );
    // Serialize school hiding against a content write; neither path may deadlock or publish after hiding.
    let hidden = repo.save_school(
        &actor,
        Some(id),
        json!({"status":"hidden","revision":school.revision}),
    );
    let edit = app.community.post_commands.post(
        &actor,
        id,
        Some(post),
        serde_json::from_value(
            json!({"title":"编辑标题","content":"编辑正文","image_asset_ids":[],"tags":[],"revision":1}),
        )
        .unwrap(),
    );
    let (hidden, edit) = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        tokio::join!(hidden, edit)
    })
    .await
    .unwrap();
    let hidden = hidden.unwrap();
    assert_eq!(hidden.status, "hidden");
    let _ = edit;
    assert!(
        app.request_auth
            .authenticate(&mini_token, linjian_api::business::SessionKind::Miniapp)
            .await
            .is_ok(),
        "hidden school preserves user login"
    );
    assert!(
        app.community
            .posts
            .posts(&mini, id, Page::default())
            .await
            .is_err()
    );
    assert!(
        app.community
            .posts
            .posts(&actor, id, Page::default())
            .await
            .is_err()
    );
    assert!(repo.branding(id, "logo", Default::default()).await.is_err());
    assert!(
        repo.search_schools(
            &mini,
            &SchoolQuery {
                search: Some("示大".into()),
                ..Default::default()
            },
            false
        )
        .await
        .unwrap()
        .is_empty()
    );
    assert!(app.school_member_binding.bind(&mini, id).await.is_err());
    assert!(repo.school_detail(&manager, id).await.is_err());
    assert!(repo.school_detail(&actor, id).await.is_ok());
    assert_eq!(
        sqlx::query_scalar::<_, Uuid>("SELECT bound_school_id FROM accounts WHERE id=$1")
            .bind(mini_id)
            .fetch_one(&pool)
            .await
            .unwrap(),
        id
    );
    assert!(
        sqlx::query_scalar::<_, bool>(
            "SELECT delivery_state='cancelled' FROM forum_outbox WHERE post_id=$1"
        )
        .bind(post)
        .fetch_one(&pool)
        .await
        .unwrap()
    );
    // Platform can maintain hidden branding and restore the school, even without active school grants.
    resource_operations
        .upload(&actor, Some(id), bytes, Default::default())
        .await
        .unwrap();
    let before: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    let restored = repo
        .save_school(
            &actor,
            Some(id),
            json!({"status":"normal","revision":hidden.revision}),
        )
        .await
        .unwrap();
    assert_eq!(restored.status, "normal");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        before
    );
    // Real HTTP routing, JSON:API pagination and browser CSRF remain enforced.
    let router = linjian_api::http::app_router(app.clone());
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/school-directory?page%5Bsize%5D=1")
                .header("Authorization", format!("Bearer {mini_token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let doc: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 16384).await.unwrap()).unwrap();
    assert_eq!(doc["data"].as_array().unwrap().len(), 1);
    assert_eq!(doc["meta"]["page"]["has_more"], true);
    let response=router.clone().oneshot(Request::builder().method("PUT").uri(format!("/api/v1/schools/{id}")).header("Cookie",format!("linjian_session={token}")).header("Content-Type","application/vnd.api+json").body(Body::from(json!({"data":{"type":"schools","attributes":{"name":"CSRF","revision":restored.revision}}}).to_string())).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn moderation_modes_preserve_policy_evidence_and_publication_boundaries() {
    use linjian_api::{business::Page, community::domain::review::digest};
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_modes_{}", Uuid::new_v4().simple());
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
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &actor,
            "自动审核校",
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
            "其他学校",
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
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'作者') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile ON CONFLICT DO NOTHING")
        .bind(root)
        .execute(&pool)
        .await
        .unwrap();
    phone_bindings_tests::verify_fixture_phone(&pool, root).await;
    app.grant(&actor, school, root, "member").await.unwrap();
    let (_, mini) = IdentityRepository(app.pool.clone())
        .session(root, linjian_api::business::SessionKind::Miniapp, None)
        .await
        .unwrap();
    let operator_id = app
        .managed_accounts
        .bootstrap("operator", "运营", "test-password-at-least-12", false)
        .await
        .unwrap();
    app.grant(&actor, school, operator_id, "operator")
        .await
        .unwrap();
    let (_, operator) = IdentityRepository(app.pool.clone())
        .session(
            operator_id,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let viewer_id = app
        .managed_accounts
        .bootstrap("viewer", "普通成员", "test-password-at-least-12", false)
        .await
        .unwrap();
    app.grant(&actor, school, viewer_id, "member")
        .await
        .unwrap();
    let (_, viewer) = IdentityRepository(app.pool.clone())
        .session(
            viewer_id,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let profile = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .school_detail(&actor, school)
        .await
        .unwrap();
    for forbidden in [&operator, &viewer, &mini] {
        assert!(
            app.schools
                .update(
                    forbidden,
                    school,
                    json!({"revision":profile.revision,"config":{"post_audit_mode":"auto"}})
                )
                .await
                .is_err()
        );
    }
    let input = |title: &str, content: &str, revision: Value| {
        serde_json::from_value(json!({"title":title,"content":content,"revision":revision}))
            .unwrap()
    };
    let pending = app
        .community
        .post_commands
        .post(
            &mini,
            school,
            None,
            input("人工待审", "待审正文", Value::Null),
        )
        .await
        .unwrap();
    assert_eq!(pending["audit_status"], "pending");
    let profile = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .school_detail(&actor, school)
        .await
        .unwrap();
    app.schools.update(&actor,school,json!({"revision":profile.revision,"config":{"post_audit_mode":"auto","comment_audit_mode":"manual"}})).await.unwrap();
    let id: Uuid = pending["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(
        app.community
            .reviews
            .review(&actor, school, id)
            .await
            .unwrap()
            .audit_status,
        "pending"
    );
    let approved = app
        .community
        .post_commands
        .post(
            &mini,
            school,
            None,
            input("自动标题", "自动全文", Value::Null),
        )
        .await
        .unwrap();
    let post: Uuid = approved["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(approved["audit_status"], "approved");
    assert_eq!(approved["created_via"], "miniapp");
    assert_eq!(approved["source_projection"], "message_v1");
    let evidence: Value =
        sqlx::query_scalar("SELECT to_jsonb(s) FROM forum_publication_snapshots s WHERE id=$1")
            .bind(
                approved["approved_snapshot_id"]
                    .as_str()
                    .unwrap()
                    .parse::<Uuid>()
                    .unwrap(),
            )
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(evidence["decision_source"], "automatic");
    assert!(evidence["moderator_id"].is_null());
    let review = app
        .community
        .reviews
        .review(&actor, school, post)
        .await
        .unwrap();
    assert_eq!(json!(review.decision_source), "automatic");
    assert!(review.decided_at.is_some());
    assert!(review.moderator_id.is_none());
    assert!(
        app.community
            .reviews
            .review(&actor, other, post)
            .await
            .is_err()
    );
    assert!(
        app.community
            .reviews
            .review(&mini, school, post)
            .await
            .is_err()
    );
    assert!(
        app.community
            .reviews
            .reviews(&operator, school, Page::default())
            .await
            .is_ok()
    );
    assert!(
        app.community
            .reviews
            .reviews(&viewer, school, Page::default())
            .await
            .is_err()
    );
    let before: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM moderation_events),(SELECT count(*) FROM forum_outbox)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let unchanged = app
        .community
        .post_commands
        .post(
            &mini,
            school,
            Some(post),
            input("自动标题", "自动全文", approved["revision"].clone()),
        )
        .await
        .unwrap();
    assert_eq!(unchanged["revision"], approved["revision"]);
    assert_eq!(
        sqlx::query_as::<_, (i64, i64)>(
            "SELECT (SELECT count(*) FROM moderation_events),(SELECT count(*) FROM forum_outbox)"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        before
    );
    let edited = app
        .community
        .post_commands
        .post(
            &mini,
            school,
            Some(post),
            input("自动标题", "修改后的全文", approved["revision"].clone()),
        )
        .await
        .unwrap();
    assert_eq!(edited["audit_status"], "approved");
    assert_ne!(
        edited["approved_snapshot_id"],
        approved["approved_snapshot_id"]
    );
    assert_eq!(
        edited["content_revision"].as_i64().unwrap(),
        approved["content_revision"].as_i64().unwrap() + 1
    );
    assert!(
        sqlx::query_scalar::<_, bool>(
            "SELECT delivery_state='cancelled' FROM forum_outbox WHERE publication_snapshot_id=$1"
        )
        .bind(
            approved["approved_snapshot_id"]
                .as_str()
                .unwrap()
                .parse::<Uuid>()
                .unwrap()
        )
        .fetch_one(&pool)
        .await
        .unwrap()
    );
    let rejected = app
        .community
        .reviews
        .moderate(
            &actor,
            school,
            post,
            serde_json::from_value(
                json!({"revision":edited["revision"],"decision":"rejected","reason":"人工拒绝"}),
            )
            .unwrap(),
            false,
        )
        .await
        .unwrap();
    let same = app
        .community
        .post_commands
        .post(
            &mini,
            school,
            Some(post),
            input("自动标题", "修改后的全文", rejected["revision"].clone()),
        )
        .await
        .unwrap();
    assert_eq!(
        same["audit_status"], "rejected",
        "no-op save cannot override human rejection"
    );
    let restored = app
        .community
        .post_commands
        .post(
            &mini,
            school,
            Some(post),
            input("自动标题", "作者重新修改", rejected["revision"].clone()),
        )
        .await
        .unwrap();
    assert_eq!(restored["audit_status"], "approved");
    assert!(app.community.reviews.moderate(&actor,school,post,serde_json::from_value(json!({"revision":restored["revision"],"decision":"approved","reason":"旧指纹","review_digest":digest(&edited).unwrap()})).unwrap(),false).await.is_err());
    // Policy changes never invalidate prior automatic evidence on ordinary reads/interactions.
    let profile = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .school_detail(&actor, school)
        .await
        .unwrap();
    app.schools
        .update(
            &actor,
            school,
            json!({"revision":profile.revision,"config":{"post_audit_mode":"manual"}}),
        )
        .await
        .unwrap();
    assert_eq!(
        app.community
            .posts
            .detail(&mini, school, post)
            .await
            .unwrap()["audit_status"],
        "approved"
    );
    let manual_edit = app
        .community
        .post_commands
        .post(
            &mini,
            school,
            Some(post),
            input("待审修改", "重新人工审核", restored["revision"].clone()),
        )
        .await
        .unwrap();
    assert_eq!(manual_edit["audit_status"], "pending");
    assert!(manual_edit["approved_snapshot_id"].is_null());
    let human = app.community.reviews.moderate(&actor,school,post,serde_json::from_value(json!({"revision":manual_edit["revision"],"decision":"approved","reason":"核对全文","review_digest":digest(&manual_edit).unwrap()})).unwrap(),false).await.unwrap();
    let review = app
        .community
        .reviews
        .review(&actor, school, post)
        .await
        .unwrap();
    assert_eq!(json!(review.decision_source), "human");
    assert_eq!(review.moderator_id, Some(root));
    // Manual comments stay private and don't notify another user before approval.
    let c = app
        .community
        .comments
        .comment(
            &mini,
            school,
            post,
            serde_json::from_value(json!({"content":"人工评论"})).unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(c["audit_status"], "pending");
    let cid: Uuid = c["id"].as_str().unwrap().parse().unwrap();
    assert!(
        !sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM notifications WHERE object_id=$1 AND kind='comment')"
        )
        .bind(cid)
        .fetch_one(&pool)
        .await
        .unwrap()
    );
    let public_comments = app
        .community
        .comments
        .comments(&viewer, school, Some(post), Page::default())
        .await
        .unwrap();
    assert!(!public_comments.iter().any(|v| v["id"] == c["id"]));
    let profile = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .school_detail(&actor, school)
        .await
        .unwrap();
    app.schools
        .update(
            &actor,
            school,
            json!({"revision":profile.revision,"config":{"comment_audit_mode":"auto"}}),
        )
        .await
        .unwrap();
    let before: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    let automatic_comment = app
        .community
        .comments
        .comment(
            &mini,
            school,
            post,
            serde_json::from_value(json!({"content":"自动评论"})).unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(automatic_comment["audit_status"], "approved");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        before
    );
    let comments = app
        .community
        .comments
        .comments(&actor, school, None, Page::default())
        .await
        .unwrap();
    assert!(comments.iter().any(|v| v["id"] == automatic_comment["id"]
        && v["decision_source"] == "automatic"
        && v["moderator_id"].is_null()));
    // Visibility is independent from moderation and fenced by revision and school.
    let cid: Uuid = automatic_comment["id"].as_str().unwrap().parse().unwrap();
    let visibility_input = |revision: Value, visibility: &str| {
        serde_json::from_value(json!({"revision":revision,"visibility":visibility})).unwrap()
    };
    assert!(
        app.community
            .comments
            .comment_visibility(
                &actor,
                other,
                cid,
                visibility_input(automatic_comment["revision"].clone(), "hidden")
            )
            .await
            .is_err()
    );
    assert!(
        app.community
            .comments
            .comment_visibility(
                &viewer,
                school,
                cid,
                visibility_input(automatic_comment["revision"].clone(), "hidden")
            )
            .await
            .is_err()
    );
    let count_before = app
        .community
        .posts
        .detail(&viewer, school, post)
        .await
        .unwrap()["comment_count"]
        .as_i64()
        .unwrap();
    let hidden = app
        .community
        .comments
        .comment_visibility(
            &actor,
            school,
            cid,
            visibility_input(automatic_comment["revision"].clone(), "hidden"),
        )
        .await
        .unwrap();
    assert_eq!(hidden["audit_status"], "approved");
    assert_eq!(hidden["visibility"], "hidden");
    assert_eq!(
        app.community
            .posts
            .detail(&viewer, school, post)
            .await
            .unwrap()["comment_count"]
            .as_i64()
            .unwrap(),
        count_before - 1
    );

    assert!(
        app.community
            .comments
            .comment_visibility(
                &actor,
                school,
                cid,
                visibility_input(automatic_comment["revision"].clone(), "visible")
            )
            .await
            .is_err()
    );
    assert!(
        app.community
            .comments
            .comment_visibility(
                &mini,
                school,
                cid,
                visibility_input(hidden["revision"].clone(), "visible")
            )
            .await
            .is_err()
    );
    let public = app
        .community
        .comments
        .comments(&viewer, school, Some(post), Page::default())
        .await
        .unwrap();
    assert!(!public.iter().any(|v| v["id"] == automatic_comment["id"]));
    let managed = app
        .community
        .comments
        .comments(
            &actor,
            school,
            None,
            Page {
                visibility: Some("hidden".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(
        managed
            .iter()
            .any(|v| v["id"] == automatic_comment["id"] && v["decision_source"] == "automatic")
    );
    assert!(
        app.community
            .comments
            .comment(
                &mini,
                school,
                post,
                serde_json::from_value(json!({"content":"回复隐藏评论","parent_id":cid})).unwrap()
            )
            .await
            .is_err()
    );
    let restored = app
        .community
        .comments
        .comment_visibility(
            &actor,
            school,
            cid,
            visibility_input(hidden["revision"].clone(), "visible"),
        )
        .await
        .unwrap();
    assert_eq!(restored["audit_status"], "approved");
    assert!(
        app.community
            .comments
            .comments(&viewer, school, Some(post), Page::default())
            .await
            .unwrap()
            .iter()
            .any(|v| v["id"] == automatic_comment["id"])
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        before
    );
    // Author content input cannot forge decision metadata.
    assert!(
        serde_json::from_value::<linjian_api::community::domain::CommentInput>(
            json!({"content":"伪造","audit_status":"approved"})
        )
        .is_err()
    );
    // Database guards still reject missing snapshots, foreign evidence, and stale policy.
    assert!(
        sqlx::query("UPDATE posts SET audit_status='approved' WHERE id=$1")
            .bind(id)
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(
        sqlx::query("UPDATE posts SET approved_snapshot_id=$2 WHERE id=$1")
            .bind(post)
            .bind(evidence["id"].as_str().unwrap().parse::<Uuid>().unwrap())
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(sqlx::query("INSERT INTO moderation_events(id,school_id,object_id,object_kind,decision,reason,decision_source,content_revision,policy_revision,policy_mode,review_digest) VALUES($1,$2,$3,'post','approved','','automatic',1,1,'auto','x')").bind(Uuid::now_v7()).bind(school).bind(post).execute(&pool).await.is_err());
    assert!(sqlx::query("INSERT INTO moderation_events(id,school_id,actor_id,object_id,object_kind,decision,reason,decision_source,content_revision,review_digest) VALUES($1,$2,$3,$4,'post','approved','','human',1,'x')").bind(Uuid::now_v7()).bind(school).bind(viewer_id).bind(post).execute(&pool).await.is_err());
    // Hidden status survives approval and cannot be used to change audit policy.
    let hidden_view = app
        .community
        .post_management
        .management_status(
            &actor,
            school,
            post,
            serde_json::from_value(
                json!({"revision":human["revision"],"visibility":"hidden","reason":""}),
            )
            .unwrap(),
        )
        .await
        .unwrap();
    let hidden = serde_json::to_value(hidden_view.post).unwrap();
    let profile = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .school_detail(&actor, school)
        .await
        .unwrap();
    app.schools
        .update(
            &actor,
            school,
            json!({"revision":profile.revision,"config":{"post_audit_mode":"auto"}}),
        )
        .await
        .unwrap();
    let hidden_edit = app
        .community
        .post_commands
        .post(
            &mini,
            school,
            Some(post),
            input("隐藏标题", "隐藏编辑", hidden["revision"].clone()),
        )
        .await
        .unwrap();
    assert_eq!(hidden_edit["audit_status"], "approved");
    assert_eq!(hidden_edit["visibility"], "hidden");
    let profile = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .school_detail(&actor, school)
        .await
        .unwrap();
    app.schools
        .update(
            &actor,
            school,
            json!({"revision":profile.revision,"status":"hidden"}),
        )
        .await
        .unwrap();
    let profile = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .school_detail(&actor, school)
        .await
        .unwrap();
    assert!(
        app.schools
            .update(
                &actor,
                school,
                json!({"revision":profile.revision,"config":{"post_audit_mode":"manual"}})
            )
            .await
            .is_err()
    );
    assert!(
        app.community
            .post_commands
            .post(&mini, school, None, input("隐藏校", "正文", Value::Null))
            .await
            .is_err()
    );
    // The write guard serializes policy selection with an in-flight configuration transaction.
    sqlx::query("UPDATE schools SET active=true WHERE id=$1")
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    let mut policy_tx = pool.begin().await.unwrap();
    sqlx::query("UPDATE schools SET config=config||'{\"post_audit_mode\":\"manual\"}'::jsonb,revision=revision+1 WHERE id=$1").bind(school).execute(&mut *policy_tx).await.unwrap();
    let service = app.community.post_commands.clone();
    let author = mini.clone();
    let mut waiting = tokio::spawn(async move {
        service
            .post(
                &author,
                school,
                None,
                serde_json::from_value(json!({"title":"并发投稿","content":"以提交后的策略为准"}))
                    .unwrap(),
            )
            .await
    });
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(100), &mut waiting)
            .await
            .is_err()
    );
    policy_tx.commit().await.unwrap();
    assert_eq!(waiting.await.unwrap().unwrap()["audit_status"], "pending");
    // Both clients obey the four independent post/comment mode combinations.
    for post_mode in ["manual", "auto"] {
        for comment_mode in ["manual", "auto"] {
            let profile =
                linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
                    .school_detail(&actor, school)
                    .await
                    .unwrap();
            app.schools.update(&actor,school,json!({"revision":profile.revision,"config":{"post_audit_mode":post_mode,"comment_audit_mode":comment_mode}})).await.unwrap();
            for author in [&actor, &mini] {
                let mut row = app
                    .community
                    .post_commands
                    .post(
                        author,
                        school,
                        None,
                        input("模式组合", "组合正文", Value::Null),
                    )
                    .await
                    .unwrap();
                assert_eq!(
                    row["audit_status"],
                    if post_mode == "auto" {
                        "approved"
                    } else {
                        "pending"
                    }
                );
                let pid: Uuid = row["id"].as_str().unwrap().parse().unwrap();
                if post_mode == "manual" {
                    let decision = serde_json::from_value(json!({"revision":row["revision"],"decision":"approved","reason":"组合核对","review_digest":digest(&row).unwrap()})).unwrap();
                    row = app
                        .community
                        .reviews
                        .moderate(&actor, school, pid, decision, false)
                        .await
                        .unwrap();
                }
                assert_eq!(row["audit_status"], "approved");
                let comment = app
                    .community
                    .comments
                    .comment(
                        author,
                        school,
                        pid,
                        serde_json::from_value(json!({"content":"组合评论"})).unwrap(),
                    )
                    .await
                    .unwrap();
                assert_eq!(
                    comment["audit_status"],
                    if comment_mode == "auto" {
                        "approved"
                    } else {
                        "pending"
                    }
                );
            }
        }
    }
    let isolated_post = app
        .community
        .post_commands
        .post(
            &actor,
            other,
            None,
            input("其他校默认", "仍须人工", Value::Null),
        )
        .await
        .unwrap();
    assert_eq!(isolated_post["audit_status"], "pending");
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn case_management_projection_and_handling() {
    use linjian_api::{
        business::{Error, Page},
        community::domain::case::{DispositionInput, ReportQueueQuery, ResolveCaseInput},
    };
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_cases_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("case-root", "显示名", "test-password-at-least-12", true)
        .await
        .unwrap();
    let actor: linjian_api::business::Actor = serde_json::from_value(json!({
        "id":root,"username":"test-admin","display_name":"测试管理员",
        "platform_admin":true,"bound_school_id":null,"grants":[]
    }))
    .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &actor,
            "案件所属学校",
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
            "其他学校",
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
    let resolved = Uuid::now_v7();
    sqlx::query("INSERT INTO cases(id,school_id,account_id,kind,content,state,resolution,feedback_type,handled_at,handled_by) VALUES($1,$2,$3,'feedback','已处理反馈','resolved','已完成','other',now(),$3)").bind(resolved).bind(school).bind(root).execute(&pool).await.unwrap();
    let (_, actor) = IdentityRepository(app.pool.clone())
        .session(
            root,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    sqlx::query("INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'提交人昵称')")
        .bind(root)
        .execute(&pool)
        .await
        .unwrap();
    let post = Uuid::now_v7();
    sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content) VALUES('web',$1,$2,$3,'搜索帖子标题','原始正文')").bind(post).bind(school).bind(root).execute(&pool).await.unwrap();
    let case = app
        .community
        .cases
        .case(
            &actor,
            school,
            serde_json::from_value(
                json!({"kind":"report","post_id":post,"content":"举报原因","images":[]}),
            )
            .unwrap(),
        )
        .await
        .unwrap();
    assert!(case.get("handled_by").is_none());
    let id: Uuid = case["id"].as_str().unwrap().parse().unwrap();
    let rows = app
        .community
        .cases
        .cases(
            &actor,
            school,
            Page {
                search: Some("搜索帖子标题".into()),
                status: Some("open".into()),
                page_size: Some(1),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["reporter_name"], "提交人昵称");
    assert_eq!(rows[0]["school_name"], "案件所属学校");
    assert!(rows[0]["handled_at"].is_null());
    assert!(
        app.community
            .cases
            .cases(
                &actor,
                school,
                Page {
                    status: Some("pending".into()),
                    ..Default::default()
                }
            )
            .await
            .is_err()
    );
    assert!(
        app.community
            .cases
            .cases(&actor, other, Page::default())
            .await
            .unwrap()
            .is_empty()
    );
    let mut member = actor.clone();
    member.platform_admin = false;
    member.grants = vec![linjian_api::business::Grant {
        school_id: school,
        role: "member".into(),
    }];
    let own = app
        .community
        .cases
        .cases(&member, school, Page::default())
        .await
        .unwrap();
    assert_eq!(own.len(), 2);
    assert!(
        own.iter()
            .all(|v| v.get("handled_by").is_none() && v.get("reporter_name").is_none())
    );
    assert!(
        app.community
            .cases
            .cases(&member, other, Page::default())
            .await
            .is_err()
    );
    let other_account = app
        .managed_accounts
        .bootstrap(
            "other-reporter",
            "其他人",
            "test-password-at-least-12",
            false,
        )
        .await
        .unwrap();
    sqlx::query("INSERT INTO cases(id,school_id,account_id,kind,content,feedback_type) VALUES($1,$2,$3,'feedback','其他人的反馈','other')").bind(Uuid::now_v7()).bind(school).bind(other_account).execute(&pool).await.unwrap();
    assert_eq!(
        app.community
            .cases
            .cases(&member, school, Page::default())
            .await
            .unwrap()
            .len(),
        2
    );
    let mut mini = actor.clone();
    mini.session_kind = linjian_api::business::SessionKind::Miniapp;
    let mini_rows = app
        .community
        .cases
        .cases(&mini, school, Page::default())
        .await
        .unwrap();
    assert!(mini_rows.iter().all(|v| v.get("handled_by").is_none()));
    let input = |revision, state: &str, resolution: &str| {
        serde_json::from_value::<ResolveCaseInput>(
            json!({"revision":revision,"state":state,"resolution":resolution}),
        )
        .unwrap()
    };
    assert!(
        app.community
            .cases
            .resolve(&mini, school, id, input(1, "resolved", "完成"))
            .await
            .is_err()
    );
    assert!(
        app.community
            .cases
            .resolve(&member, school, id, input(1, "resolved", "完成"))
            .await
            .is_err()
    );
    assert!(matches!(
        app.community
            .cases
            .resolve(&actor, other, id, input(1, "resolved", "完成"))
            .await,
        Err(Error::Conflict)
    ));
    let before: Value =
        sqlx::query_scalar("SELECT linjian_post_document(p) FROM posts p WHERE id=$1")
            .bind(post)
            .fetch_one(&pool)
            .await
            .unwrap();
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    let (first, second) = tokio::join!(
        app.community
            .cases
            .resolve(&actor, school, id, input(1, "resolved", "核实处理")),
        app.community
            .cases
            .resolve(&actor, school, id, input(1, "dismissed", "核实驳回"))
    );
    assert_ne!(first.is_ok(), second.is_ok());
    let handled = first.or(second).unwrap();
    assert_eq!(handled.record.revision, 2);
    assert_eq!(handled.handled_by, Some(root));
    assert!(handled.handled_at.is_some());
    let repeated = app
        .community
        .cases
        .resolve(
            &actor,
            school,
            id,
            input(2, handled.record.state.as_str(), &handled.record.resolution),
        )
        .await
        .unwrap();
    assert_eq!(repeated.handled_at, handled.handled_at);
    assert_eq!(repeated.record.revision, 2);
    assert!(matches!(
        app.community
            .cases
            .resolve(
                &actor,
                school,
                id,
                input(1, handled.record.state.as_str(), &handled.record.resolution)
            )
            .await,
        Err(Error::Conflict)
    ));
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM audit_events WHERE action='case.resolve' AND object_id=$1"
        )
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap(),
        1
    );
    // An audit failure rolls back metadata and revision as well as state.
    sqlx::raw_sql("CREATE FUNCTION reject_case_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='case.resolve' THEN RAISE EXCEPTION 'audit unavailable'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_case_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION reject_case_audit();").execute(&pool).await.unwrap();
    assert!(
        app.community
            .cases
            .resolve(&actor, school, id, input(2, "resolved", "修正处理说明"))
            .await
            .is_err()
    );
    let after: Value = sqlx::query_scalar("SELECT to_jsonb(c) FROM cases c WHERE id=$1")
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(after["revision"], 2);
    assert_eq!(after["resolution"], handled.record.resolution);
    assert_eq!(
        after["handled_at"]
            .as_str()
            .unwrap()
            .parse::<chrono::DateTime<chrono::Utc>>()
            .unwrap(),
        handled.handled_at.unwrap()
    );
    sqlx::raw_sql(
        "DROP TRIGGER reject_case_audit ON audit_events; DROP FUNCTION reject_case_audit();",
    )
    .execute(&pool)
    .await
    .unwrap();
    let corrected = app
        .community
        .cases
        .resolve(&actor, school, id, input(2, "resolved", "修正处理说明"))
        .await
        .unwrap();
    assert_eq!(corrected.record.revision, 3);
    assert!(corrected.handled_at > handled.handled_at);
    assert_eq!(
        sqlx::query_scalar::<_, Value>("SELECT linjian_post_document(p) FROM posts p WHERE id=$1")
            .bind(post)
            .fetch_one(&pool)
            .await
            .unwrap(),
        before
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        outbox
    );
    // Reporter fallback uses public display name, never username or contact.
    sqlx::query("DELETE FROM miniapp_users WHERE account_id=$1")
        .bind(root)
        .execute(&pool)
        .await
        .unwrap();
    let found = app
        .community
        .cases
        .cases(
            &actor,
            school,
            Page {
                search: Some("显示名".into()),
                page_size: Some(1),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(found.len(), 2); // size+1 is fetched before JSON:API truncation.
    assert!(found.iter().all(|v| v["reporter_name"] == "显示名"));
    let queue = |value| serde_json::from_value::<ReportQueueQuery>(value).unwrap();
    let create_report = || async {
        let receipt = app
            .community
            .cases
            .case(
                &actor,
                school,
                serde_json::from_value(
                    json!({"kind":"report","post_id":post,"content":"站外引流证据"}),
                )
                .unwrap(),
            )
            .await
            .unwrap();
        receipt["id"].as_str().unwrap().parse::<Uuid>().unwrap()
    };
    let first_report = create_report().await;
    let other_report = create_report().await;
    let work = app
        .community
        .cases
        .report_workbench(&actor, school, first_report)
        .await
        .unwrap();
    assert_eq!(work["related_open_count"], 1);
    let target_revision = work["target"]["revision"].as_i64().unwrap();
    let report_queue = app
        .community
        .cases
        .report_queue(
            &actor,
            school,
            queue(json!({"search":"原始正文", "sort":"oldest", "page[size]":"1"})),
        )
        .await
        .unwrap();
    assert_eq!(report_queue["open_count"], 2);
    assert_eq!(report_queue["items"][0]["id"], first_report.to_string());
    assert!(matches!(
        app.community
            .cases
            .report_workbench(&actor, other, first_report)
            .await,
        Err(Error::NotFound)
    ));
    let key = Uuid::now_v7();
    let command = |note: &str| {
        serde_json::from_value::<DispositionInput>(json!({
            "action":"take_post_offline","reason_code":"spam","note":note,"case_revision":1,
            "target_revision":target_revision,"request_id":key
        }))
        .unwrap()
    };
    sqlx::raw_sql("CREATE FUNCTION refuse_structured_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='case.resolve' THEN RAISE EXCEPTION 'audit unavailable'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_structured_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION refuse_structured_audit();").execute(&pool).await.unwrap();
    assert!(
        app.community
            .cases
            .dispose_report(&actor, school, first_report, command(""))
            .await
            .is_err()
    );
    let unchanged = app
        .community
        .cases
        .report_workbench(&actor, school, first_report)
        .await
        .unwrap();
    assert_eq!(unchanged["state"], "open");
    assert_eq!(unchanged["target"], work["target"]);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        outbox
    );
    sqlx::raw_sql("DROP TRIGGER refuse_structured_audit ON audit_events; DROP FUNCTION refuse_structured_audit();").execute(&pool).await.unwrap();
    let (initial, concurrent) = tokio::join!(
        app.community
            .cases
            .dispose_report(&actor, school, first_report, command("")),
        app.community
            .cases
            .dispose_report(&actor, school, first_report, command(""))
    );
    let (initial, initial_replay) = initial.unwrap();
    let (concurrent, concurrent_replay) = concurrent.unwrap();
    assert_eq!(initial, concurrent);
    assert_ne!(initial_replay, concurrent_replay);
    assert_eq!(initial["effect"]["after"], "offline");
    assert!(matches!(
        app.community
            .cases
            .dispose_report(&actor, school, first_report, command("different"))
            .await,
        Err(Error::Conflict)
    ));
    assert!(matches!(
        app.community
            .cases
            .dispose_report(&actor, school, other_report, command(""))
            .await,
        Err(Error::Conflict)
    ));
    assert_eq!(
        app.community
            .cases
            .report_workbench(&actor, school, other_report)
            .await
            .unwrap()["state"],
        "open"
    );
    assert!(matches!(
        app.community
            .cases
            .resolve(
                &actor,
                school,
                first_report,
                input(2, "dismissed", "旧入口覆盖")
            )
            .await,
        Err(Error::Conflict)
    ));
    let disposition_id = initial["id"].as_str().unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM audit_events WHERE detail->>'disposition_id'=$1"
        )
        .bind(disposition_id)
        .fetch_one(&pool)
        .await
        .unwrap(),
        2
    );
    let reply = Uuid::now_v7();
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,root_id,content,audit_status) VALUES($1,$2,$3,$4,$1,'评论当前正文','approved')")
        .bind(reply).bind(school).bind(post).bind(root).execute(&pool).await.unwrap();
    let comment_report = Uuid::now_v7();
    let pending_comment = Uuid::now_v7();
    for report_id in [comment_report, pending_comment] {
        let reporter = if report_id == comment_report {
            root
        } else {
            other_account
        };
        sqlx::query("INSERT INTO cases(id,school_id,account_id,kind,post_id,comment_id,content,reason_category,comment_evidence) VALUES($1,$2,$3,'report',$4,$5,'举报评论','privacy',$6)")
            .bind(report_id).bind(school).bind(reporter).bind(post).bind(reply)
            .bind(json!({"content":"举报时评论","revision":1,"captured_at":chrono::Utc::now()})).execute(&pool).await.unwrap();
    }
    let command = |action, reason, note, revision| {
        serde_json::from_value::<DispositionInput>(json!({
            "action":action,"reason_code":reason,"note":note,"case_revision":1,
            "target_revision":revision,"request_id":Uuid::now_v7()
        }))
        .unwrap()
    };
    let initial_outbox = sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    let (hidden, _) = app
        .community
        .cases
        .dispose_report(
            &actor,
            school,
            comment_report,
            command("hide_comment", "privacy", "", Some(1_i64)),
        )
        .await
        .unwrap();
    assert_eq!(hidden["effect"]["after"], "hidden");
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT audit_status FROM comments WHERE id=$1")
            .bind(reply)
            .fetch_one(&pool)
            .await
            .unwrap(),
        "approved"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        initial_outbox
    );
    let (deleted, _) = app
        .community
        .cases
        .dispose_report(
            &actor,
            school,
            other_report,
            command("delete_target", "spam", "已核实", Some(target_revision + 1)),
        )
        .await
        .unwrap();
    assert_eq!(deleted["effect"]["after"], "deleted");
    assert_eq!(deleted["note"], "已核实");
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT resolution FROM cases WHERE id=$1")
            .bind(other_report)
            .fetch_one(&pool)
            .await
            .unwrap(),
        "举报已处理"
    );
    let independent = app
        .community
        .cases
        .report_workbench(&actor, school, pending_comment)
        .await
        .unwrap();
    assert_eq!(independent["state"], "open");
    assert_eq!(independent["target"]["status"], "deleted");
    let (dismissed, _) = app
        .community
        .cases
        .dispose_report(
            &actor,
            school,
            pending_comment,
            command("dismiss", "insufficient_evidence", "", None),
        )
        .await
        .unwrap();
    assert_eq!(dismissed["state"], "dismissed");
    assert!(dismissed["effect"].is_null());
    assert!(matches!(
        app.community
            .cases
            .dispose_report(
                &actor,
                school,
                resolved,
                command("dismiss", "no_violation", "", None)
            )
            .await,
        Err(Error::NotFound)
    ));
    sqlx::query(
        "UPDATE school_memberships SET role='revoked' WHERE account_id=$1 AND school_id=$2",
    )
    .bind(root)
    .bind(school)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE accounts SET platform_admin=false WHERE id=$1")
        .bind(root)
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        app.community
            .cases
            .cases(&actor, school, Page::default())
            .await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        app.community
            .cases
            .resolve(&actor, school, id, input(3, "resolved", "再次处理"))
            .await,
        Err(Error::Forbidden)
    ));
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn post_management_order_status_import_and_live_permissions() {
    use linjian_api::{
        business::{Error, Grant},
        community::domain::{PostInput, post_import::*, post_management::*},
    };
    fn content(title: &str, revision: Option<i64>) -> PostInput {
        PostInput {
            audience: None,
            title: title.into(),
            content: format!("{title}的正文"),
            image_asset_ids: vec![],
            tags: vec!["校园".into()],
            candidate_tag_ids: vec![],
            revision,
        }
    }
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_management_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "管理昵称", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (token, actor) = IdentityRepository(app.pool.clone())
        .session(
            root,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &actor,
            "管理甲校",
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
            "管理乙校",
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
    let mut ids = Vec::new();
    for i in 0..4 {
        ids.push(
            app.community
                .post_management
                .management_write(&actor, school, None, content(&format!("帖子{i}"), None))
                .await
                .unwrap()
                .post
                .id,
        );
    }
    let list = app
        .community
        .post_management
        .management_list(
            &actor,
            school,
            PostManagementFilters {
                page_size: Some(2),
                is_top: Some(false),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    // Repository returns one lookahead row; HTTP truncates it for pagination.
    assert_eq!(list.items.len(), 3);
    assert_eq!(list.items[0].post.id, ids[3]);
    assert_eq!(list.items[0].post.author_nickname, "管理昵称");
    assert!(list.items[0].cover_image.is_none());
    assert!(!list.items[0].post.is_top);
    let before: (i64,i64,i64) = sqlx::query_as("SELECT (SELECT browse FROM posts WHERE id=$1),(SELECT count(*) FROM forum_outbox),(SELECT count(*) FROM forum_publication_snapshots)").bind(ids[3]).fetch_one(&pool).await.unwrap();
    let read = app
        .community
        .post_management
        .management_detail(&actor, school, ids[3])
        .await
        .unwrap();
    assert_eq!(read.post.audit_status, "pending");
    let noop = app
        .community
        .post_management
        .management_write(
            &actor,
            school,
            Some(ids[3]),
            content("帖子3", Some(read.post.revision)),
        )
        .await
        .unwrap();
    assert_eq!(noop.post.revision, read.post.revision);
    let after: (i64,i64,i64) = sqlx::query_as("SELECT (SELECT browse FROM posts WHERE id=$1),(SELECT count(*) FROM forum_outbox),(SELECT count(*) FROM forum_publication_snapshots)").bind(ids[3]).fetch_one(&pool).await.unwrap();
    assert_eq!(before, after);
    let original = list
        .items
        .iter()
        .take(2)
        .map(|r| ReorderPostRow {
            id: r.post.id,
            revision: r.post.revision,
        })
        .collect();
    let reorder = ReorderPostsInput {
        order_revision: list.order_revision,
        is_top: false,
        page: 1,
        page_size: 2,
        original,
        ordered_ids: vec![ids[2], ids[3]],
    };
    let order_revision = app
        .community
        .post_management
        .management_reorder(&actor, school, reorder)
        .await
        .unwrap();
    assert!(order_revision > list.order_revision);
    let ordered = app
        .community
        .post_management
        .management_list(
            &actor,
            school,
            PostManagementFilters {
                is_top: Some(false),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(
        ordered.items.iter().map(|r| r.post.id).collect::<Vec<_>>(),
        vec![ids[2], ids[3], ids[1], ids[0]]
    );
    assert_eq!(
        ordered.items[0].post.content_revision,
        list.items[1].post.content_revision
    );
    let stale = ReorderPostsInput {
        order_revision: list.order_revision,
        is_top: false,
        page: 1,
        page_size: 2,
        original: vec![
            ReorderPostRow {
                id: ids[3],
                revision: read.post.revision,
            },
            ReorderPostRow {
                id: ids[2],
                revision: 1,
            },
        ],
        ordered_ids: vec![ids[3], ids[2]],
    };
    assert!(matches!(
        app.community
            .post_management
            .management_reorder(&actor, school, stale)
            .await,
        Err(Error::Conflict)
    ));
    let post = &ordered.items[0].post;
    let pin = app
        .community
        .post_management
        .management_pin(
            &actor,
            school,
            post.id,
            PinPostInput {
                revision: post.revision,
                is_top: true,
            },
        )
        .await
        .unwrap();
    assert!(pin.post.is_top);
    assert_eq!(pin.post.content_revision, post.content_revision);
    assert_eq!(pin.post.audit_status, post.audit_status);
    let same_pin = app
        .community
        .post_management
        .management_pin(
            &actor,
            school,
            post.id,
            PinPostInput {
                revision: pin.post.revision,
                is_top: true,
            },
        )
        .await
        .unwrap();
    assert_eq!(same_pin.post.revision, pin.post.revision);
    let untouched: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(untouched, before.1);
    assert!(
        app.community
            .post_management
            .management_status(
                &actor,
                school,
                post.id,
                SetPostStatusInput {
                    revision: pin.post.revision,
                    visibility: PostVisibility::Offline,
                    reason: String::new()
                }
            )
            .await
            .is_err()
    );
    let offline = app
        .community
        .post_management
        .management_status(
            &actor,
            school,
            post.id,
            SetPostStatusInput {
                revision: pin.post.revision,
                visibility: PostVisibility::Offline,
                reason: "违规内容".into(),
            },
        )
        .await
        .unwrap();
    assert_eq!(offline.post.visibility, "offline");
    assert!(offline.post.is_top);
    let filtered = app
        .community
        .post_management
        .management_list(
            &actor,
            school,
            PostManagementFilters {
                visibility: Some("offline".into()),
                audit_status: Some("pending".into()),
                is_top: Some(true),
                tag: Some("校园".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(filtered.items.len(), 1);
    assert!(
        app.community
            .post_management
            .management_detail(&actor, other, post.id)
            .await
            .is_err()
    );
    let approved=app.community.reviews.moderate(&actor,school,post.id,serde_json::from_value(json!({"revision":offline.post.revision,"decision":"approved","review_digest":offline.post.review_digest})).unwrap(),false).await.unwrap();
    assert_eq!(approved["visibility"], "offline");
    let hidden = app
        .community
        .post_management
        .management_status(
            &actor,
            school,
            post.id,
            serde_json::from_value(
                json!({"revision":approved["revision"],"visibility":"hidden","reason":""}),
            )
            .unwrap(),
        )
        .await
        .unwrap();
    assert!(hidden.post.is_top);
    app.community
        .post_management
        .management_delete(&actor, school, post.id, hidden.post.revision)
        .await
        .unwrap();
    assert!(
        app.community
            .post_management
            .management_detail(&actor, school, post.id)
            .await
            .is_err()
    );
    assert!(
        app.community
            .post_commands
            .delete_post(&actor, school, post.id, hidden.post.revision + 1)
            .await
            .is_err()
    );
    let deleted_pin: bool = sqlx::query_scalar("SELECT is_top FROM posts WHERE id=$1")
        .bind(post.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(!deleted_pin);
    // Failed commit must roll back the first row, audit, order version and Outbox.
    let preview = app
        .community
        .post_import
        .preview_post_import(
            &actor,
            school,
            "posts.csv".into(),
            "标题,正文\n导入一,内容一\n导入二,内容二\n"
                .as_bytes()
                .to_vec(),
        )
        .await
        .unwrap();
    assert!(preview.errors.is_empty());
    sqlx::query("INSERT INTO blocked_words(id,school_id,word,active) VALUES($1,$2,'内容二',true)")
        .bind(Uuid::new_v4())
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    let counters_before:(i64,i64,i64,i64)=sqlx::query_as("SELECT (SELECT count(*) FROM posts),(SELECT count(*) FROM forum_outbox),(SELECT count(*) FROM audit_events),(SELECT revision FROM post_order_versions WHERE school_id=$1)").bind(school).fetch_one(&pool).await.unwrap();
    let key = Uuid::new_v4();
    let commit = || CommitPostImport {
        revision: preview.revision,
        digest: preview.digest.clone(),
        idempotency_key: key,
    };
    assert!(
        app.community
            .post_import
            .commit_post_import(&actor, school, preview.id, commit())
            .await
            .is_err()
    );
    let counters_after:(i64,i64,i64,i64)=sqlx::query_as("SELECT (SELECT count(*) FROM posts),(SELECT count(*) FROM forum_outbox),(SELECT count(*) FROM audit_events),(SELECT revision FROM post_order_versions WHERE school_id=$1)").bind(school).fetch_one(&pool).await.unwrap();
    assert_eq!(counters_before, counters_after);
    sqlx::query("DELETE FROM blocked_words WHERE school_id=$1")
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    let committed = app
        .community
        .post_import
        .commit_post_import(&actor, school, preview.id, commit())
        .await
        .unwrap();
    assert_eq!(committed.result.len(), 2);
    assert!(committed.rows.is_empty());
    let retried = app
        .community
        .post_import
        .commit_post_import(&actor, school, preview.id, commit())
        .await
        .unwrap();
    assert_eq!(committed.result, retried.result);
    assert!(
        app.community
            .post_import
            .commit_post_import(&actor, other, preview.id, commit())
            .await
            .is_err()
    );
    let errors = app
        .community
        .post_import
        .preview_post_import(
            &actor,
            school,
            "posts.csv".into(),
            "标题,正文\n只有标题,\n".as_bytes().to_vec(),
        )
        .await
        .unwrap();
    assert_eq!(errors.errors[0].row, 2);
    assert!(
        app.community
            .post_import
            .commit_post_import(
                &actor,
                school,
                errors.id,
                CommitPostImport {
                    revision: errors.revision,
                    digest: errors.digest,
                    idempotency_key: Uuid::new_v4()
                }
            )
            .await
            .is_err()
    );
    let expiry = app
        .community
        .post_import
        .preview_post_import(
            &actor,
            school,
            "posts.csv".into(),
            "标题,正文\n过期,内容\n".as_bytes().to_vec(),
        )
        .await
        .unwrap();
    sqlx::query("UPDATE post_import_jobs SET expires_at=now()-interval '1 second' WHERE id=$1")
        .bind(expiry.id)
        .execute(&pool)
        .await
        .unwrap();
    let expired = app
        .community
        .post_import
        .post_import_detail(&actor, school, expiry.id)
        .await
        .unwrap();
    assert_eq!(expired.state, "expired");
    assert!(expired.rows.is_empty());
    let operator_id = app
        .managed_accounts
        .bootstrap("operator", "操作昵称", "test-password-at-least-12", false)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO school_memberships(account_id,school_id,role) VALUES($1,$2,'operator')",
    )
    .bind(operator_id)
    .bind(school)
    .execute(&pool)
    .await
    .unwrap();
    let (_, mut operator) = IdentityRepository(app.pool.clone())
        .session(
            operator_id,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    operator.grants = vec![Grant {
        school_id: school,
        role: "operator".into(),
    }];
    assert!(
        app.community
            .post_management
            .management_write(&operator, school, None, content("禁止新增", None))
            .await
            .is_err()
    );
    assert!(
        app.community
            .post_import
            .preview_post_import(&operator, school, "p.csv".into(), b"a,b".to_vec())
            .await
            .is_err()
    );
    assert!(
        app.community
            .post_management
            .management_list(&operator, school, Default::default())
            .await
            .is_ok()
    );
    let existing = app
        .community
        .post_management
        .management_detail(&operator, school, ids[0])
        .await
        .unwrap();
    assert!(
        app.community
            .post_management
            .management_write(
                &operator,
                school,
                Some(ids[0]),
                content("由操作员编辑", Some(existing.post.revision))
            )
            .await
            .is_ok()
    );
    sqlx::query("DELETE FROM school_memberships WHERE account_id=$1")
        .bind(operator_id)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.community
            .post_management
            .management_list(&operator, school, Default::default())
            .await
            .is_err()
    );
    assert!(
        app.community
            .post_management
            .management_detail(&operator, school, ids[0])
            .await
            .is_err()
    );
    let mut bearer = actor.clone();
    bearer.session_kind = linjian_api::business::SessionKind::Miniapp;
    assert!(
        app.community
            .post_management
            .management_list(&bearer, school, Default::default())
            .await
            .is_err()
    );
    // HTTP response metadata and strict DELETE preconditions / CSRF remain enforced.
    let router = linjian_api::http::app_router(app.clone());
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!(
                    "/api/v1/schools/{school}/post-management?page%5Bsize%5D=2"
                ))
                .header("Cookie", format!("linjian_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["cache-control"], "private, no-store");
    let doc: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap()).unwrap();
    assert_eq!(doc["data"].as_array().unwrap().len(), 2);
    assert!(doc["meta"]["order_revision"].as_i64().unwrap() > 0);
    assert_eq!(doc["data"][0]["type"], "post-management");
    assert!(doc["data"][0]["attributes"].get("sort_order").is_none());
    let boundary = "linjian-import-test";
    let multipart = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"posts.csv\"\r\nContent-Type: text/csv\r\n\r\n标题,正文\r\nHTTP导入,HTTP正文\r\n--{boundary}--\r\n"
    );
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/schools/{school}/post-imports"))
                .header("Cookie", format!("linjian_session={token}"))
                .header("Origin", "http://localhost:5173")
                .header("X-CSRF-Token", &actor.csrf)
                .header(
                    "Content-Type",
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(multipart))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["cache-control"], "private, no-store");
    let doc: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap()).unwrap();
    assert_eq!(doc["data"]["type"], "post-imports");
    assert_eq!(
        doc["data"]["attributes"]["rows"][0]["post"]["title"],
        "HTTP导入"
    );
    for with_csrf in [false, true] {
        let mut request = Request::builder()
            .method("DELETE")
            .uri(format!(
                "/api/v1/schools/{school}/post-management/{}",
                ids[0]
            ))
            .header("Cookie", format!("linjian_session={token}"))
            .header("Origin", "http://localhost:5173");
        if with_csrf {
            request = request.header("X-CSRF-Token", &actor.csrf);
        }
        let response = router
            .clone()
            .oneshot(request.body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            if with_csrf {
                StatusCode::BAD_REQUEST
            } else {
                StatusCode::FORBIDDEN
            }
        );
    }
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn post_management_concurrent_reorders_preserve_source_intents() {
    use linjian_api::{business::Error, community::domain::post_management::*};
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_order_upgrade_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let account = Uuid::new_v4();
    let school = Uuid::new_v4();
    sqlx::query("INSERT INTO accounts(id,username,display_name,password_hash,platform_admin) VALUES($1,'order-root','排序管理员','unused',true)").bind(account).execute(&pool).await.unwrap();
    sqlx::query(
        "INSERT INTO schools(id,name,latitude,longitude) VALUES($1,'并发排序学校',23.1,113.3)",
    )
    .bind(school)
    .execute(&pool)
    .await
    .unwrap();
    for (top, status) in [
        (100, "visible"),
        (50, "hidden"),
        (0, "visible"),
        (0, "visible"),
        (0, "deleted"),
    ] {
        sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content,is_top,visibility,created_at) VALUES('web',$1,$2,$3,'排序标题','排序正文',$4,$5,'2026-11-01T00:00:00Z')").bind(Uuid::new_v4()).bind(school).bind(account).bind(top > 0).bind(status).execute(&pool).await.unwrap();
    }
    let counters: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT sum(revision)::bigint FROM posts),(SELECT count(*) FROM forum_outbox)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let (_, actor) = IdentityRepository(app.pool.clone())
        .session(
            account,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let list = app
        .community
        .post_management
        .management_list(
            &actor,
            school,
            PostManagementFilters {
                is_top: Some(false),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(list.items.len(), 2);
    let request = || ReorderPostsInput {
        order_revision: list.order_revision,
        is_top: false,
        page: 1,
        page_size: 30,
        original: list
            .items
            .iter()
            .map(|r| ReorderPostRow {
                id: r.post.id,
                revision: r.post.revision,
            })
            .collect(),
        ordered_ids: list.items.iter().rev().map(|r| r.post.id).collect(),
    };
    let (one, two) = tokio::join!(
        app.community
            .post_management
            .management_reorder(&actor, school, request()),
        app.community
            .post_management
            .management_reorder(&actor, school, request())
    );
    assert!(matches!(
        (&one, &two),
        (Ok(_), Err(Error::Conflict)) | (Err(Error::Conflict), Ok(_))
    ));
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(outbox, counters.1);
    let config_version: i64 = sqlx::query_scalar("SELECT revision FROM schools WHERE id=$1")
        .bind(school)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(config_version, 1);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn home_menu_scope_import_and_revision_fencing() {
    use linjian_api::schools::{
        domain::home_menu::{CatalogQuery, OrderInput, TagInput},
        south::adapter::postgres::Repository,
    };
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_home_menu_{}", Uuid::new_v4().simple());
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
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(&actor, "甲校", 23.1, 113.3, ["广东省", "广州市", "天河区"])
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let other: Uuid = app
        .schools
        .create(&actor, "乙校", 23.1, 113.3, ["广东省", "广州市", "天河区"])
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let repo = Repository(pool.clone());
    let input: TagInput = serde_json::from_value(
        json!({"name":"校园","menu_status":"hot","enable_status":"enabled"}),
    )
    .unwrap();
    let tag = repo
        .home_menu_save(&actor, school, None, input)
        .await
        .unwrap();
    let id: Uuid = tag["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(
        repo.home_menu_list(&actor, school, true).await.unwrap()["tags"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(repo.home_menu_delete(&actor, other, id, 1).await.is_err());
    // Readers take one committed snapshot even while management/refresh hold
    // the identity, school and authorization fence exclusively.
    let mut blocker = pool.begin().await.unwrap();
    for query in [
        "SELECT school_id FROM school_authorization_guards WHERE school_id=$1 FOR UPDATE",
        "SELECT id FROM schools WHERE id=$1 FOR UPDATE",
    ] {
        sqlx::query(query)
            .bind(school)
            .fetch_one(&mut *blocker)
            .await
            .unwrap();
    }
    sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
        .bind(root)
        .fetch_one(&mut *blocker)
        .await
        .unwrap();
    tokio::time::timeout(std::time::Duration::from_millis(750), async {
        assert_eq!(
            repo.home_menu_list(&actor, school, true).await.unwrap()["tags"][0]["id"],
            tag["id"]
        );
        repo.home_menu_list(&actor, school, false).await.unwrap();
        repo.home_menu_filtered(&actor, school, &CatalogQuery::default(), false)
            .await
            .unwrap();
        repo.home_menu_settings(&actor, school).await.unwrap();
        let words = linjian_api::schools::domain::blocked_words::WordQuery::default();
        repo.blocked_list(&actor, Some(school), &words)
            .await
            .unwrap();
        repo.blocked_list(&actor, None, &words).await.unwrap();
        let artwork = linjian_api::schools::north::artwork::Service(Repository(pool.clone()));
        artwork
            .list_scoped(
                &actor,
                Some(school),
                linjian_api::business::Page::default(),
                "operation.banner.read",
            )
            .await
            .unwrap();
    })
    .await
    .expect("menu GET must not wait for management or refresh locks");
    blocker.rollback().await.unwrap();
    assert_eq!(
        repo.home_menu_list(&actor, school, true).await.unwrap()["tags"][0]["id"],
        tag["id"]
    );
    let preview = repo
        .home_menu_import_preview(
            &actor,
            school,
            "tags.csv",
            "菜单/标签名称,菜单状态,是否启用,排序\n活动,shown,enabled,2\n".as_bytes(),
        )
        .await
        .unwrap();
    let job: Uuid = preview["id"].as_str().unwrap().parse().unwrap();
    let digest = preview["digest"].as_str().unwrap();
    assert!(
        repo.home_menu_import_commit(&actor, other, job, digest)
            .await
            .is_err()
    );
    let result = repo
        .home_menu_import_commit(&actor, school, job, digest)
        .await
        .unwrap();
    assert_eq!(
        repo.home_menu_import_commit(&actor, school, job, digest)
            .await
            .unwrap(),
        result
    );
    assert!(
        repo.home_menu_order(
            &actor,
            school,
            OrderInput {
                ids: vec![id],
                catalog_revision: 2
            }
        )
        .await
        .is_err()
    );
    let filtered = repo
        .home_menu_filtered(
            &actor,
            school,
            &CatalogQuery {
                search: Some("活动".into()),
                ..Default::default()
            },
            false,
        )
        .await
        .unwrap();
    assert_eq!(filtered["tags"].as_array().unwrap().len(), 1);
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    assert!(repo.home_menu_list(&actor, school, true).await.is_err());
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn blocked_words_scope_import_and_order_fencing() {
    use linjian_api::{
        business::Error,
        schools::{
            domain::blocked_words::{OrderInput, WordInput, WordQuery},
            south::adapter::postgres::Repository,
        },
    };
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_words_{}", Uuid::new_v4().simple());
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
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(&actor, "甲校", 23.1, 113.3, ["广东省", "广州市", "天河区"])
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let other: Uuid = app
        .schools
        .create(&actor, "乙校", 23.1, 113.3, ["广东省", "广州市", "天河区"])
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let repo = Repository(pool.clone());
    let input = |word: &str| WordInput {
        word: word.into(),
        remark: "说明".into(),
        active: true,
        revision: 0,
    };
    let local = repo
        .blocked_save(&actor, Some(school), None, input("校园词"))
        .await
        .unwrap();
    let id: Uuid = local["id"].as_str().unwrap().parse().unwrap();
    repo.blocked_save(&actor, None, None, input("全局词"))
        .await
        .unwrap();
    assert!(matches!(
        repo.blocked_save(&actor, Some(school), None, input("校园词")).await,
        Err(Error::Invalid(message)) if message.contains("已存在")
    ));
    assert!(
        repo.blocked_delete(&actor, Some(other), id, 1)
            .await
            .is_err()
    );
    let community = linjian_api::community::south::adapter::postgres::Repository::new(pool.clone());
    assert!(community.check_words(school, "包含校园词").await.is_err());
    assert!(community.check_words(other, "包含校园词").await.is_ok());
    assert!(community.check_words(other, "包含全局词").await.is_err());
    let preview = repo
        .blocked_import_preview(
            &actor,
            Some(school),
            "words.csv",
            "屏蔽词,备注,状态\n导入词,用途,启用\n".as_bytes(),
        )
        .await
        .unwrap();
    let job: Uuid = preview["id"].as_str().unwrap().parse().unwrap();
    let digest = preview["digest"].as_str().unwrap();
    assert!(
        repo.blocked_import_commit(&actor, Some(other), job, digest)
            .await
            .is_err()
    );
    let result = repo
        .blocked_import_commit(&actor, Some(school), job, digest)
        .await
        .unwrap();
    assert_eq!(result["count"], 1);
    assert_eq!(
        repo.blocked_import_commit(&actor, Some(school), job, digest)
            .await
            .unwrap(),
        result
    );
    let list = repo
        .blocked_list(
            &actor,
            Some(school),
            &WordQuery {
                ordering: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let ids: Vec<Uuid> = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .rev()
        .map(|v| v["id"].as_str().unwrap().parse().unwrap())
        .collect();
    let revision = list["order_revision"].as_i64().unwrap();
    repo.blocked_order(
        &actor,
        Some(school),
        OrderInput {
            ids: ids.clone(),
            order_revision: revision,
        },
    )
    .await
    .unwrap();
    assert!(matches!(
        repo.blocked_order(
            &actor,
            Some(school),
            OrderInput {
                ids,
                order_revision: revision
            }
        )
        .await,
        Err(Error::Conflict)
    ));
    let mut operator = actor.clone();
    operator.platform_admin = false;
    operator.grants = vec![linjian_api::business::Grant {
        school_id: school,
        role: "operator".into(),
    }];
    assert!(
        repo.blocked_save(&operator, Some(school), None, input("拒绝"))
            .await
            .is_err()
    );
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(outbox, 0);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn operations_scope_metrics_configuration_and_feedback_deletion() {
    use crate::operations_fixture::{Command, Service};
    use linjian_api::operations::{domain::Query, south::adapter::postgres::Repository};
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_operations_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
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
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let s: Uuid = app
        .schools
        .create(
            &actor,
            "运营学校",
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
            "其他学校",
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
    let media = linjian_api::schools::north::artwork::Service(
        linjian_api::schools::south::adapter::postgres::Repository(pool.clone()),
    );
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(256, 256)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let asset = media
        .upload(&actor, Some(s), png.get_ref().clone(), Default::default())
        .await
        .unwrap();
    let global = media
        .upload(&actor, None, png.get_ref().clone(), Default::default())
        .await
        .unwrap();
    let ops = Service(Repository(pool.clone(), Default::default()));
    let input = |image: Value, title: &str| {
        serde_json::from_value(json!({"revision":0,"title":title,"content":"说明","image_ref":image,"action":{"kind":"none"},"active":true,"sort_order":0,"starts_at":null,"ends_at":null,"popup_strategy":"daily","popup_interval_days":1})).unwrap()
    };
    let banner = ops
        .execute(
            &actor,
            Some(s),
            Command::Save {
                kind: "banner".into(),
                id: None,
                input: input(asset["image_ref"].clone(), "校园广告"),
            },
        )
        .await
        .unwrap();
    let id: Uuid = banner["id"].as_str().unwrap().parse().unwrap();
    let direct = ops
        .execute(
            &actor,
            Some(s),
            Command::Get {
                kind: "banner".into(),
                id,
            },
        )
        .await
        .unwrap();
    assert!(
        direct["image_url"]
            .as_str()
            .unwrap()
            .contains("/operations-images/")
    );
    let platform = ops
        .execute(
            &actor,
            None,
            Command::Save {
                kind: "banner".into(),
                id: None,
                input: input(global["image_ref"].clone(), "平台广告"),
            },
        )
        .await
        .unwrap();
    assert!(
        ops.execute(
            &actor,
            Some(other),
            Command::Save {
                kind: "banner".into(),
                id: None,
                input: input(asset["image_ref"].clone(), "跨校图片")
            }
        )
        .await
        .is_err()
    );
    let display = ops
        .execute(&actor, Some(s), Command::Display)
        .await
        .unwrap();
    assert_eq!(display["banners"].as_array().unwrap().len(), 2);
    assert_eq!(display["banners"][0]["id"], banner["id"]);
    assert_eq!(display["banners"][1]["id"], platform["id"]);
    assert!(display.get("qrcode").is_none());
    let image_path = display["banners"][0]["image_url"].as_str().unwrap();
    assert_eq!(
        image_path,
        format!("/api/v1/schools/{s}/operation-media/{id}")
    );
    let artwork_router = linjian_api::http::app_router(app.clone());
    for (path, status) in [
        (image_path.to_owned(), StatusCode::OK),
        (
            format!("/api/v1/schools/{other}/operation-media/{id}"),
            StatusCode::NOT_FOUND,
        ),
    ] {
        let response = artwork_router
            .clone()
            .oneshot(
                Request::builder()
                    .uri(path)
                    .header("Cookie", format!("linjian_session={token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), status);
    }
    let response = artwork_router
        .oneshot(
            Request::builder()
                .uri(image_path)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let event_id = Uuid::new_v4();
    let cycle = Uuid::new_v4();
    let occurred_at = chrono::Utc::now();
    let ev = |event_id, event_type: &str| {
        serde_json::from_value(json!({"event_id":event_id,"resource_id":id,"event_type":event_type,"display_cycle":cycle,"occurred_at":occurred_at,"channel":null,"target_version_id":null,"placement":"home_banner","attempt_id":if event_type=="click"{Some(event_id)}else{None}})).unwrap()
    };
    ops.execute(
        &actor,
        Some(s),
        Command::Services(
            linjian_api::operations::domain::services::ServiceCommand::Metric(ev(event_id, "view")),
        ),
    )
    .await
    .unwrap();
    ops.execute(
        &actor,
        Some(s),
        Command::Services(
            linjian_api::operations::domain::services::ServiceCommand::Metric(ev(event_id, "view")),
        ),
    )
    .await
    .unwrap();
    ops.execute(
        &actor,
        Some(s),
        Command::Services(
            linjian_api::operations::domain::services::ServiceCommand::Metric(ev(
                Uuid::new_v4(),
                "view",
            )),
        ),
    )
    .await
    .unwrap();
    let click = Uuid::new_v4();
    let (a, b) = tokio::join!(
        ops.execute(
            &actor,
            Some(s),
            Command::Services(
                linjian_api::operations::domain::services::ServiceCommand::Metric(ev(
                    click, "click"
                ))
            )
        ),
        ops.execute(
            &actor,
            Some(s),
            Command::Services(
                linjian_api::operations::domain::services::ServiceCommand::Metric(ev(
                    click, "click"
                ))
            )
        )
    );
    a.unwrap();
    b.unwrap();
    let counts: (i64, i64, i64) =
        sqlx::query_as("SELECT views,clicks,revision FROM operation_resources WHERE id=$1")
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(counts, (1, 1, 1));
    assert!(
        ops.execute(
            &actor,
            Some(other),
            Command::Services(
                linjian_api::operations::domain::services::ServiceCommand::Metric(ev(
                    Uuid::new_v4(),
                    "view"
                ))
            )
        )
        .await
        .is_err()
    );
    // Explicitly authorized school operators manage only their own banners.
    let uid = app
        .managed_accounts
        .bootstrap("operator", "运营", "test-password-at-least-12", false)
        .await
        .unwrap();
    app.school_permissions.save_authorization(&actor, s, uid, serde_json::from_value(json!({
        "catalog_version":linjian_api::schools::domain::permissions::CATALOG_VERSION,
        "expected_revision":"0","role":"operator","reason":"平台授予本校广告管理",
        "overrides": (["read","create","update","delete"].map(|action| json!({"permission_key":format!("operation.banner.{action}"),"effect":"allow"})))
    })).unwrap()).await.unwrap();
    let (_, operator) = IdentityRepository(app.pool.clone())
        .session(
            uid,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    assert!(
        ops.execute(
            &operator,
            Some(s),
            Command::List {
                kind: "banner".into(),
                q: Query::default()
            }
        )
        .await
        .is_ok()
    );
    assert!(
        ops.execute(
            &operator,
            Some(s),
            Command::List {
                kind: "banner".into(),
                q: Query {
                    defaults: true,
                    ..Default::default()
                }
            }
        )
        .await
        .is_ok()
    );
    let operator_banner = ops
        .execute(
            &operator,
            Some(s),
            Command::Save {
                kind: "banner".into(),
                id: None,
                input: input(asset["image_ref"].clone(), "操作员广告"),
            },
        )
        .await
        .unwrap();
    ops.execute(
        &operator,
        Some(s),
        Command::Delete {
            kind: "banner".into(),
            id: operator_banner["id"].as_str().unwrap().parse().unwrap(),
            revision: 1,
        },
    )
    .await
    .unwrap();
    assert!(
        ops.execute(
            &operator,
            None,
            Command::Delete {
                kind: "banner".into(),
                id: platform["id"].as_str().unwrap().parse().unwrap(),
                revision: 1,
            }
        )
        .await
        .is_err()
    );
    assert!(
        ops.execute(&operator, None, Command::Customer)
            .await
            .is_err()
    );
    assert!(
        media
            .prepare_contact_qr(
                &operator,
                global["id"].as_str().unwrap().parse().unwrap(),
                Default::default()
            )
            .await
            .is_err()
    );
    let mut tiny_png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(1, 1)
        .write_to(&mut tiny_png, image::ImageFormat::Png)
        .unwrap();
    let tiny = media
        .upload(&actor, None, tiny_png.into_inner(), Default::default())
        .await
        .unwrap();
    let invalid_cfg = serde_json::from_value(json!({"revision":0,"enabled":true,"business_asset_id":null,"join_asset_id":null,"service_asset_id":tiny["id"],"fallback_asset_id":null,"note":""})).unwrap();
    assert!(
        ops.execute(&actor, None, Command::SaveCustomer(invalid_cfg))
            .await
            .is_err()
    );
    let mut oversized = png.get_ref().clone();
    oversized.resize(512 * 1024 + 1, 0);
    let large = media
        .upload(&actor, None, oversized.clone(), Default::default())
        .await
        .unwrap();
    let large_cfg = serde_json::from_value(json!({"revision":0,"enabled":true,"business_asset_id":null,"join_asset_id":null,"service_asset_id":null,"fallback_asset_id":large["id"],"note":""})).unwrap();
    assert!(
        ops.execute(&actor, None, Command::SaveCustomer(large_cfg))
            .await
            .is_err()
    );
    assert!(
        media
            .upload_with_usage(
                &actor,
                None,
                oversized,
                Default::default(),
                "operation.banner.create",
                Some("customer_contact_qr")
            )
            .await
            .is_err()
    );
    let cfg=serde_json::from_value(json!({"revision":0,"enabled":true,"business_asset_id":null,"join_asset_id":null,"service_asset_id":null,"fallback_asset_id":global["id"],"note":""})).unwrap();
    ops.execute(&actor, None, Command::SaveCustomer(cfg))
        .await
        .unwrap();
    let display = ops
        .execute(&actor, Some(s), Command::Display)
        .await
        .unwrap();
    assert_eq!(display["customer"]["enabled"], true);
    assert_eq!(
        display["customer"]["contact_sources"],
        json!({"service":"fallback","join":"fallback","business":"fallback"})
    );
    assert!(
        display["customer"]["business"]
            .as_str()
            .unwrap()
            .contains("/customer-images/business?revision=")
    );
    sqlx::query("UPDATE operational_media SET created_at=now()-interval '9 days'")
        .execute(&pool)
        .await
        .unwrap();
    app.media.0.cleanup().await.unwrap();
    assert!(
        ops.download(
            &actor,
            s,
            crate::operations_fixture::MediaRequest::Customer("business".into())
        )
        .await
        .is_ok()
    );
    let mut member = actor.clone();
    member.platform_admin = false;
    member.grants = vec![linjian_api::business::Grant {
        school_id: s,
        role: "member".into(),
    }];
    assert!(
        ops.execute(&member, Some(s), Command::Display)
            .await
            .is_ok()
    );
    assert!(
        ops.execute(&member, Some(other), Command::Display)
            .await
            .is_err()
    );
    assert!(ops.execute(&member, None, Command::Customer).await.is_err());
    for kind in ["service", "join", "business"] {
        let image = ops
            .download(
                &member,
                s,
                crate::operations_fixture::MediaRequest::Customer(kind.into()),
            )
            .await
            .unwrap();
        assert_eq!(&image.bytes, png.get_ref());
        assert!(
            ops.download(
                &member,
                other,
                crate::operations_fixture::MediaRequest::Customer(kind.into())
            )
            .await
            .is_err()
        );
    }
    let customer_input = |revision, enabled, service, fallback| {
        serde_json::from_value(json!({"revision":revision,"enabled":enabled,"business_asset_id":null,"join_asset_id":null,"service_asset_id":service,"fallback_asset_id":fallback,"note":"咨询请备注来意"})).unwrap()
    };
    let empty: Option<Uuid> = None;
    let global_id: Uuid = global["id"].as_str().unwrap().parse().unwrap();
    let school_asset_id: Uuid = asset["id"].as_str().unwrap().parse().unwrap();
    assert!(
        ops.execute(
            &operator,
            None,
            Command::SaveCustomer(customer_input(1, true, empty, Some(global_id)))
        )
        .await
        .is_err()
    );
    assert!(
        ops.execute(
            &actor,
            None,
            Command::SaveCustomer(customer_input(0, true, empty, Some(global_id)))
        )
        .await
        .is_err()
    );
    assert!(
        ops.execute(
            &actor,
            None,
            Command::SaveCustomer(customer_input(1, true, Some(school_asset_id), empty))
        )
        .await
        .is_err()
    );
    let mut dedicated_png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(384, 384)
        .write_to(&mut dedicated_png, image::ImageFormat::Png)
        .unwrap();
    let dedicated_asset = media
        .upload(
            &actor,
            None,
            dedicated_png.get_ref().clone(),
            Default::default(),
        )
        .await
        .unwrap();
    let dedicated_id: Uuid = dedicated_asset["id"].as_str().unwrap().parse().unwrap();
    ops.execute(
        &actor,
        None,
        Command::SaveCustomer(customer_input(1, true, Some(dedicated_id), Some(global_id))),
    )
    .await
    .unwrap();
    let preferred = ops
        .download(
            &member,
            s,
            crate::operations_fixture::MediaRequest::Customer("service".into()),
        )
        .await
        .unwrap();
    assert_eq!(&preferred.bytes, dedicated_png.get_ref());
    let fallback = ops
        .download(
            &member,
            s,
            crate::operations_fixture::MediaRequest::Customer("join".into()),
        )
        .await
        .unwrap();
    assert_eq!(&fallback.bytes, png.get_ref());
    let schema_name: String = sqlx::query_scalar("SELECT current_schema()")
        .fetch_one(&pool)
        .await
        .unwrap();
    let single_pool = PgPoolOptions::new()
        .max_connections(1)
        .after_connect(move |connection, _| {
            let query = format!("SET search_path TO {schema_name}");
            Box::pin(async move {
                sqlx::query(sqlx::AssertSqlSafe(query))
                    .execute(connection)
                    .await?;
                Ok(())
            })
        })
        .connect_with((*pool.connect_options()).clone())
        .await
        .unwrap();
    let single_ops = crate::operations_fixture::Service(
        linjian_api::operations::south::adapter::postgres::Repository(
            single_pool.clone(),
            ops.0.1.clone(),
        ),
    );
    let image = tokio::time::timeout(
        std::time::Duration::from_secs(3),
        single_ops.download(
            &member,
            s,
            crate::operations_fixture::MediaRequest::Customer("service".into()),
        ),
    )
    .await
    .expect("download must not acquire a nested connection")
    .unwrap();
    assert_eq!(&image.bytes, dedicated_png.get_ref());
    single_pool.close().await;
    ops.execute(
        &actor,
        None,
        Command::SaveCustomer(customer_input(2, true, Some(dedicated_id), empty)),
    )
    .await
    .unwrap();
    let dedicated = ops
        .execute(&member, Some(s), Command::Display)
        .await
        .unwrap();
    assert_eq!(dedicated["customer"]["join"], Value::Null);
    assert_eq!(dedicated["customer"]["business"], Value::Null);
    assert_eq!(
        dedicated["customer"]["contact_sources"],
        json!({"service":"dedicated","join":"unavailable","business":"unavailable"})
    );
    assert!(
        dedicated["customer"]["service"]
            .as_str()
            .unwrap()
            .ends_with("?revision=3")
    );
    assert!(
        ops.download(
            &member,
            s,
            crate::operations_fixture::MediaRequest::Customer("service".into())
        )
        .await
        .is_ok()
    );
    assert!(
        ops.download(
            &member,
            s,
            crate::operations_fixture::MediaRequest::Customer("join".into())
        )
        .await
        .is_err()
    );
    ops.execute(
        &actor,
        None,
        Command::SaveCustomer(customer_input(3, true, empty, empty)),
    )
    .await
    .unwrap();
    let missing = ops
        .execute(&member, Some(s), Command::Display)
        .await
        .unwrap();
    assert_eq!(missing["customer"]["enabled"], true);
    for kind in ["service", "join", "business"] {
        assert_eq!(missing["customer"][kind], Value::Null);
    }
    ops.execute(
        &actor,
        None,
        Command::SaveCustomer(customer_input(4, false, empty, Some(global_id))),
    )
    .await
    .unwrap();
    let disabled = ops
        .execute(&member, Some(s), Command::Display)
        .await
        .unwrap();
    assert_eq!(disabled["customer"], json!({"enabled":false}));
    let tiny_id: Uuid = tiny["id"].as_str().unwrap().parse().unwrap();
    sqlx::query("UPDATE customer_config SET fallback_asset_id=$1")
        .bind(tiny_id)
        .execute(&pool)
        .await
        .unwrap();
    ops.execute(
        &actor,
        None,
        Command::SaveCustomer(customer_input(5, false, empty, Some(tiny_id))),
    )
    .await
    .unwrap();
    assert!(
        ops.execute(
            &actor,
            None,
            Command::SaveCustomer(customer_input(6, true, empty, Some(tiny_id)))
        )
        .await
        .is_err()
    );
    assert!(
        ops.download(
            &member,
            s,
            crate::operations_fixture::MediaRequest::Customer("service".into())
        )
        .await
        .is_err()
    );
    assert!(
        ops.download(
            &member,
            s,
            crate::operations_fixture::MediaRequest::Customer("unknown".into())
        )
        .await
        .is_err()
    );
    let image = app
        .media
        .put(
            &actor,
            s,
            "feedback_evidence",
            png.into_inner(),
            Uuid::new_v4(),
        )
        .await
        .unwrap();
    let image = image["url"].as_str().unwrap().to_owned();
    let submission = Uuid::new_v4();
    let feedback = || {
        serde_json::from_value(json!({"feedback_type":"bug_report","content":"页面问题","contact":"微信联系","images":[image],"submission_key":submission})).unwrap()
    };
    let f = ops
        .execute(
            &actor,
            Some(s),
            Command::Submit {
                input: feedback(),
                ip: Some("127.0.0.1".into()),
            },
        )
        .await
        .unwrap();
    assert_eq!(
        ops.execute(
            &actor,
            Some(s),
            Command::Submit {
                input: feedback(),
                ip: None
            }
        )
        .await
        .unwrap()["id"],
        f["id"]
    );
    let fid: Uuid = f["id"].as_str().unwrap().parse().unwrap();
    let detail = ops
        .execute(&operator, Some(s), Command::FeedbackGet(fid))
        .await
        .unwrap();
    assert_eq!(detail["submitted_ip"], "127.0.0.1");
    assert_eq!(detail["feedback_type"], "bug_report");
    assert!(
        ops.execute(
            &operator,
            Some(s),
            Command::FeedbackDelete {
                id: fid,
                revision: 1
            }
        )
        .await
        .is_err()
    );
    assert!(
        ops.execute(
            &actor,
            Some(other),
            Command::FeedbackDelete {
                id: fid,
                revision: 1
            }
        )
        .await
        .is_err()
    );
    ops.execute(
        &actor,
        Some(s),
        Command::FeedbackDelete {
            id: fid,
            revision: 1,
        },
    )
    .await
    .unwrap();
    assert!(
        ops.execute(&actor, Some(s), Command::FeedbackGet(fid))
            .await
            .is_err()
    );
    assert!(
        app.community
            .cases
            .cases(&actor, s, Default::default())
            .await
            .unwrap()
            .is_empty()
    );
    assert!(
        app.community
            .cases
            .resolve(
                &actor,
                s,
                fid,
                serde_json::from_value(
                    json!({"revision":2,"state":"resolved","resolution":"不应复活"})
                )
                .unwrap()
            )
            .await
            .is_err()
    );
    ops.execute(
        &actor,
        Some(s),
        Command::Delete {
            kind: "banner".into(),
            id,
            revision: 1,
        },
    )
    .await
    .unwrap();
    assert!(
        ops.execute(
            &actor,
            Some(s),
            Command::Services(
                linjian_api::operations::domain::services::ServiceCommand::Metric(ev(
                    Uuid::new_v4(),
                    "view"
                ))
            )
        )
        .await
        .is_err()
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    // HTTP verifies the JSON:API boundary plus Origin/CSRF, not just repository methods.
    let router = linjian_api::http::app_router(app);
    let path = format!("/api/v1/schools/{s}/home-banners");
    for private_path in [
        "/api/v1/platform/customer-config".to_owned(),
        format!("/api/v1/schools/{s}/operations-display"),
        format!("/api/v1/schools/{s}/customer-images/service"),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri(&private_path)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            StatusCode::UNAUTHORIZED,
            "{private_path}"
        );
    }
    let res = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(&path)
                .header("cookie", format!("linjian_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    for path in [
        "/api/v1/platform/home-popups",
        "/api/v1/platform/home-banners",
        "/api/v1/platform/customer-config",
    ] {
        let res = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri(path)
                    .header("cookie", format!("linjian_session={token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK, "{path}");
    }
    let res = router
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(&path)
                .header("cookie", format!("linjian_session={token}"))
                .header("content-type", "application/vnd.api+json")
                .body(Body::from(
                    json!({"data":{"type":"home-banners","attributes":{}}}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn management_sessions_bind_origin_and_remove_enterprise_directory() {
    use linjian_api::business::SessionKind;
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_origins_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let remaining: i64 = sqlx::query_scalar("SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema() AND (table_name LIKE 'wecom_%' OR table_name IN ('oauth_states','forum_publication_configuration'))").fetch_one(&pool).await.unwrap();
    assert_eq!(remaining, 0);
    let remaining: i64 = sqlx::query_scalar("SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND (column_name LIKE 'wecom_%' OR (table_name='source_connection_versions' AND column_name='public_origin'))").fetch_one(&pool).await.unwrap();
    assert_eq!(remaining, 0);
    let mut options = bootstrap::Options::local();
    options.endpoints = linjian_api::config::origins::PublicEndpoints::parse(
        |key| match key {
            "LINJIAN_ADMIN_WEB_ORIGIN" => Some("https://admin.example.com".into()),
            "LINJIAN_OFFICIAL_ACCOUNT_WEB_ORIGIN" => Some("https://m.example.com".into()),
            "LINJIAN_BROWSER_ORIGINS" => {
                Some(r#"["https://m.example.com","https://admin.example.com"]"#.into())
            }
            _ => None,
        },
        false,
    )
    .unwrap();
    options.insecure_local_auth = false;
    options.admin_captcha = admin_login_tests::options(&pool).await.admin_captcha;
    let app = bootstrap::build_application(pool.clone(), options);
    let id = app
        .managed_accounts
        .bootstrap("admin", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let router = linjian_api::http::app_router(app.clone());
    let captcha_id = admin_login_tests::captcha(&pool, "https://admin.example.com").await;
    let login = json!({"data":{"type":"sessions","attributes":{"username":"admin","password":"test-password-at-least-12","captcha_id":captcha_id,"captcha_code":"A7K9"}}});
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/sessions")
                .header("Content-Type", "application/vnd.api+json")
                .header("Origin", "https://admin.example.com:443")
                .body(Body::from(login.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let cookie = response.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .to_owned();
    assert!(
        cookie.contains("HttpOnly") && cookie.contains("Secure") && cookie.contains("SameSite=Lax")
    );
    assert!(!cookie.contains("Domain="));
    let document: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
    assert!(
        document["data"]["attributes"]["user"]
            .get("wecom_authenticated")
            .is_none()
    );
    let csrf = document["data"]["attributes"]["csrf"].as_str().unwrap();
    let token = cookie
        .split(';')
        .next()
        .unwrap()
        .strip_prefix("linjian_session=")
        .unwrap();
    let actor = app
        .request_auth
        .authenticate(token, SessionKind::AdminBrowser)
        .await
        .unwrap();
    assert_eq!(
        actor.login_origin.as_deref(),
        Some("https://admin.example.com")
    );
    assert!(
        app.request_auth
            .authenticate(token, SessionKind::Miniapp)
            .await
            .is_err()
    );
    for (origin, supplied_csrf, expected) in [
        (None, Some(csrf), StatusCode::FORBIDDEN),
        (
            Some("https://m.example.com"),
            Some(csrf),
            StatusCode::FORBIDDEN,
        ),
        (
            Some("https://admin.example.com"),
            None,
            StatusCode::FORBIDDEN,
        ),
        (
            Some("https://admin.example.com"),
            Some("forged"),
            StatusCode::FORBIDDEN,
        ),
        (
            Some("https://admin.example.com"),
            Some(csrf),
            StatusCode::OK,
        ),
    ] {
        let mut request = Request::builder()
            .method("PUT")
            .uri("/api/v1/profile")
            .header("Content-Type", "application/vnd.api+json")
            .header("Cookie", format!("linjian_session={token}"));
        if let Some(origin) = origin {
            request = request.header("Origin", origin);
        }
        if let Some(csrf) = supplied_csrf {
            request = request.header("X-CSRF-Token", csrf);
        }
        let response = router
            .clone()
            .oneshot(
                request
                    .body(Body::from(
                        json!({"data":{"type":"accounts","attributes":{"display_name":"新名称"}}})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), expected);
    }
    // A global source-set change cannot move an existing session to another admin entrance.
    let (other_token, other_origin_actor) = IdentityRepository(app.pool.clone())
        .session(
            id,
            SessionKind::AdminBrowser,
            Some("https://other.example.com"),
        )
        .await
        .unwrap();
    assert_ne!(other_origin_actor.login_origin, actor.login_origin);
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/v1/profile")
                .header("Content-Type", "application/vnd.api+json")
                .header("Origin", "https://admin.example.com")
                .header("Cookie", format!("linjian_session={other_token}"))
                .header("X-CSRF-Token", &other_origin_actor.csrf)
                .body(Body::from(
                    json!({"data":{"type":"accounts","attributes":{"display_name":"不应生效"}}})
                        .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    app.managed_accounts
        .reset(&actor, id, "new-password-at-least-12")
        .await
        .unwrap();
    assert!(
        app.request_auth
            .authenticate(token, SessionKind::AdminBrowser)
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

#[path = "statistics/mod.rs"]
mod statistics_tests;

#[path = "media_gc/mod.rs"]
mod media_gc_tests;

#[path = "post_recommendation/mod.rs"]
mod post_recommendation_tests;

#[path = "miniapp_profile/mod.rs"]
mod miniapp_profile_tests;
#[path = "site_settings/mod.rs"]
mod site_settings_tests;
