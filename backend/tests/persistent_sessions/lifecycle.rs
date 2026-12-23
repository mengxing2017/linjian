use crate::{
    Body, PgPool, Request, ServiceExt, StatusCode, Uuid, Value, bootstrap, database, isolated,
    json, migration,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Error, SessionKind, hash},
    identity::domain::miniapp::{Logout, Refresh},
    miniapp_users::domain::StatusInput,
};

struct Fixture {
    admin: PgPool,
    pool: PgPool,
    schema: String,
    app: bootstrap::Application,
    root: linjian_api::business::Actor,
    ready: Value,
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn refresh_does_not_exclusively_lock_identity_rows_read_by_other_requests() {
    let fixture = Fixture::new().await;
    let account: Uuid = fixture.ready["user"]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let mut reader = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT a.id FROM accounts a JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=$1 FOR SHARE OF a,u")
        .bind(account).fetch_one(&mut *reader).await.unwrap();
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(1),
        fixture.refresh(&fixture.ready, Uuid::new_v4()),
    )
    .await;
    reader.rollback().await.unwrap();
    let value = result
        .expect("refresh unnecessarily waits for identity readers")
        .unwrap();
    assert_ne!(value["refresh_token"], fixture.ready["refresh_token"]);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn refresh_lock_contention_returns_retryable_http_error_without_consuming_token() {
    let fixture = Fixture::new().await;
    let account: Uuid = fixture.ready["user"]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let key = Uuid::new_v4();
    let mut writer = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
        .bind(account)
        .fetch_one(&mut *writer)
        .await
        .unwrap();
    let document = json!({"data":{"type":"sessions","attributes":{
        "refresh_token":fixture.ready["refresh_token"],"request_key":key
    }}});
    let request = Request::builder()
        .method("POST")
        .uri("/api/v1/auth/miniapp/refresh")
        .header("content-type", "application/vnd.api+json")
        .body(Body::from(document.to_string()))
        .unwrap();
    let result = tokio::time::timeout(std::time::Duration::from_millis(1500), async {
        let response = linjian_api::http::app_router(fixture.app.clone())
            .oneshot(request)
            .await
            .unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), 8192)
            .await
            .unwrap();
        (status, serde_json::from_slice::<Value>(&bytes).unwrap())
    })
    .await;
    writer.rollback().await.unwrap();
    let (status, response) = result.expect("refresh must not remain pending on an identity writer");
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(response["errors"][0]["code"], "unavailable");
    let consumed: bool = sqlx::query_scalar(
        "SELECT consumed_at IS NOT NULL FROM miniapp_refresh_tokens WHERE token_hash=$1",
    )
    .bind(hash(fixture.ready["refresh_token"].as_str().unwrap()))
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert!(
        !consumed,
        "a timed-out refresh must leave its token recoverable"
    );
    let first = fixture.refresh(&fixture.ready, key).await.unwrap();
    assert_eq!(fixture.refresh(&fixture.ready, key).await.unwrap(), first);
    fixture.close().await;
}

impl Fixture {
    async fn new() -> Self {
        let admin = PgPool::connect(
            &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
        )
        .await
        .unwrap();
        let schema = format!("persistent_sessions_{}", Uuid::new_v4().simple());
        let pool = isolated(&admin, &schema).await;
        database::migrate(&pool).await.unwrap();
        let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
        let account = app
            .managed_accounts
            .bootstrap("session-root", "管理员", "test-password-at-least-12", true)
            .await
            .unwrap();
        let (_, root) = IdentityRepository(app.pool.clone())
            .session(
                account,
                SessionKind::AdminBrowser,
                Some("http://localhost:5173"),
            )
            .await
            .unwrap();
        let school = app
            .schools
            .create(
                &root,
                "会话学校",
                23.1,
                113.3,
                ["广东省", "广州市", "天河区"],
            )
            .await
            .unwrap()["id"]
            .clone();
        let progress = app
            .onboarding
            .start("test-session-app", "session-openid")
            .await
            .unwrap();
        app.onboarding
            .command(
                "confirm",
                serde_json::from_value(json!({"ticket":progress["ticket"],"acceptances":[]}))
                    .unwrap(),
            )
            .await
            .unwrap();
        let ready = app.onboarding.command("complete", serde_json::from_value(json!({"ticket":progress["ticket"],"school_id":school,"request_key":Uuid::new_v4(),"profile":{"nickname":"会话测试用户","avatar":{"kind":"default"}}})).unwrap()).await.unwrap();
        assert_eq!(ready["state"], "ready");
        assert!(ready.get("token").is_none());
        Self {
            admin,
            pool,
            schema,
            app,
            root,
            ready,
        }
    }

    async fn refresh(&self, value: &Value, key: Uuid) -> linjian_api::business::Result<Value> {
        self.app
            .miniapp_sessions
            .refresh_miniapp(Refresh {
                refresh_token: value["refresh_token"].as_str().unwrap().into(),
                request_key: key,
            })
            .await
    }

    async fn close(self) {
        self.pool.close().await;
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DROP SCHEMA {} CASCADE",
            self.schema
        )))
        .execute(&self.admin)
        .await
        .unwrap();
        self.admin.close().await;
    }
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn empty_home_reads_do_not_wait_for_access_session_row_writes() {
    let fixture = Fixture::new().await;
    let token = fixture.ready["access_token"].as_str().unwrap();
    let school = fixture.ready["user"]["bound_school_id"].as_str().unwrap();
    for table in [
        "posts",
        "comments",
        "post_reactions",
        "notifications",
        "home_menu_tags",
    ] {
        let count: i64 =
            sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT count(*) FROM {table}")))
                .fetch_one(&fixture.pool)
                .await
                .unwrap();
        assert_eq!(count, 0, "fixture business table must be empty: {table}");
    }
    let last_seen: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT last_seen_at FROM sessions WHERE token_hash=$1")
            .bind(hash(token))
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    let mut blocker = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT token_hash FROM sessions WHERE token_hash=$1 FOR UPDATE")
        .bind(hash(token))
        .fetch_one(&mut *blocker)
        .await
        .unwrap();
    let router = linjian_api::http::app_router(fixture.app.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let client = reqwest::Client::new();
    let mut results = Vec::new();
    for path in [
        format!("/api/v1/schools/{school}/post-summaries"),
        format!("/api/v1/schools/{school}/home-menu"),
        format!("/api/v1/schools/{school}/hot-posts"),
        "/api/v1/miniapp/notification-summary".into(),
    ] {
        let result = tokio::time::timeout(std::time::Duration::from_secs(1), async {
            let response = client
                .get(format!("http://{address}{path}"))
                .bearer_auth(token)
                .send()
                .await
                .unwrap();
            let status = response.status();
            let bytes = response.bytes().await.unwrap();
            (status, serde_json::from_slice::<Value>(&bytes).unwrap())
        })
        .await;
        results.push((path, result));
    }
    drop(client);
    server.abort();
    let _ = server.await;
    blocker.rollback().await.unwrap();
    for (path, result) in results {
        let (status, document) = result
            .unwrap_or_else(|_| panic!("empty homepage read waited on session write: {path}"));
        assert_eq!(status, StatusCode::OK, "{path}: {document}");
        if path.ends_with("post-summaries") || path.ends_with("hot-posts") {
            assert_eq!(document["data"], json!([]));
        } else if path.ends_with("home-menu") {
            assert_eq!(document["data"]["attributes"]["tags"], json!([]));
        } else {
            assert_eq!(document["data"]["attributes"]["unread_count"], 0);
        }
    }
    let unchanged: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT last_seen_at FROM sessions WHERE token_hash=$1")
            .bind(hash(token))
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(
        unchanged, last_seen,
        "miniapp reads must not write access session activity"
    );
    fixture
        .app
        .miniapp_sessions
        .logout_miniapp(Logout {
            refresh_token: fixture.ready["refresh_token"].as_str().unwrap().into(),
        })
        .await
        .unwrap();
    assert!(
        fixture
            .app
            .request_auth
            .authenticate(token, SessionKind::Miniapp)
            .await
            .is_err()
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn media_reads_do_not_lock_identity_or_schools_and_reject_committed_bans() {
    use linjian_api::miniapp_users::south::adapter::postgres::{guard_read, guard_write};
    let fixture = Fixture::new().await;
    let actor = fixture
        .app
        .request_auth
        .authenticate(
            fixture.ready["access_token"].as_str().unwrap(),
            SessionKind::Miniapp,
        )
        .await
        .unwrap();
    let school: Uuid = sqlx::query_scalar("SELECT bound_school_id FROM accounts WHERE id=$1")
        .bind(actor.id)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    let mut first = fixture.pool.begin().await.unwrap();
    guard_read(&mut first, &actor, school).await.unwrap();
    let mut second = fixture.pool.begin().await.unwrap();
    tokio::time::timeout(
        std::time::Duration::from_secs(2),
        guard_read(&mut second, &actor, school),
    )
    .await
    .expect("readers must not serialize")
    .unwrap();
    for (query, id) in [
        (
            "SELECT id FROM accounts WHERE id=$1 FOR UPDATE NOWAIT",
            actor.id,
        ),
        (
            "SELECT account_id FROM miniapp_users WHERE account_id=$1 FOR UPDATE NOWAIT",
            actor.id,
        ),
        (
            "SELECT id FROM schools WHERE id=$1 FOR UPDATE NOWAIT",
            school,
        ),
    ] {
        let mut writer = fixture.pool.begin().await.unwrap();
        sqlx::query(query)
            .bind(id)
            .fetch_one(&mut *writer)
            .await
            .expect("MVCC readers must not block identity or school writers");
        writer.rollback().await.unwrap();
    }
    // Other pure reads must also remain available while an identity writer owns
    // the rows. Use a third connection; this catches accidental FOR UPDATE/SHARE.
    let mut blocker = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
        .bind(actor.id)
        .execute(&mut *blocker)
        .await
        .unwrap();
    sqlx::query("SELECT account_id FROM miniapp_users WHERE account_id=$1 FOR UPDATE")
        .bind(actor.id)
        .execute(&mut *blocker)
        .await
        .unwrap();
    use linjian_api::miniapp_users::south::port::PhoneBindingStore;
    let users =
        linjian_api::miniapp_users::south::adapter::postgres::Repository(fixture.pool.clone());
    tokio::time::timeout(
        std::time::Duration::from_secs(2),
        users.phone_binding(&actor),
    )
    .await
    .expect("phone GET must not wait for identity writes")
    .unwrap();
    tokio::time::timeout(
        std::time::Duration::from_secs(2),
        fixture
            .app
            .community
            .account_notifications
            .account_notification_summary(&actor),
    )
    .await
    .expect("notification GET must not wait for identity writes")
    .unwrap();
    blocker.rollback().await.unwrap();
    first.commit().await.unwrap();
    second.commit().await.unwrap();
    let mut writer = fixture.pool.begin().await.unwrap();
    guard_write(&mut writer, &actor, school).await.unwrap();
    writer.commit().await.unwrap();
    let revision: i64 =
        sqlx::query_scalar("SELECT revision FROM miniapp_users WHERE account_id=$1")
            .bind(actor.id)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    linjian_api::miniapp_users::south::adapter::postgres::Repository(fixture.pool.clone())
        .status(
            &fixture.root,
            None,
            actor.id,
            StatusInput {
                status: "banned".into(),
                reason: "读图授权回归".into(),
                revision,
                operation: None,
                ban_id: None,
                duration_seconds: None,
                ban_expires_at: None,
            },
        )
        .await
        .unwrap();
    let mut reader = fixture.pool.begin().await.unwrap();
    assert!(matches!(
        guard_read(&mut reader, &actor, school).await,
        Err(Error::MiniappBanned)
    ));
    reader.rollback().await.unwrap();
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn persistent_sessions_rotate_atomically_recover_and_revoke_every_generation() {
    let fixture = Fixture::new().await;
    let router = linjian_api::http::app_router(fixture.app.clone());
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/miniapp/upgrade")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let response = router
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri("/api/v1/auth/session")
                .header(
                    "authorization",
                    format!("Bearer {}", fixture.ready["access_token"].as_str().unwrap()),
                )
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let token = fixture.ready["access_token"].as_str().unwrap();
    sqlx::query("UPDATE sessions SET last_seen_at=now()-interval '2 days' WHERE token_hash=$1")
        .bind(hash(token))
        .execute(&fixture.pool)
        .await
        .unwrap();
    let actor = fixture
        .app
        .request_auth
        .authenticate(token, SessionKind::Miniapp)
        .await
        .unwrap();
    assert!(!actor.platform_admin);
    sqlx::query("UPDATE sessions SET last_seen_at=now()-interval '31 minutes' WHERE token_hash=$1")
        .bind(&fixture.root.session_hash)
        .execute(&fixture.pool)
        .await
        .unwrap();
    assert!(matches!(
        IdentityRepository(fixture.app.pool.clone())
            .authenticate("unknown", SessionKind::AdminBrowser)
            .await,
        Err(Error::Unauthorized)
    ));
    let admin_valid: bool =
        sqlx::query_scalar("SELECT linjian_session_valid(s) FROM sessions s WHERE token_hash=$1")
            .bind(&fixture.root.session_hash)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert!(!admin_valid);
    sqlx::query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1")
        .bind(hash(token))
        .execute(&fixture.pool)
        .await
        .unwrap();
    assert!(matches!(
        fixture
            .app
            .request_auth
            .authenticate(token, SessionKind::Miniapp)
            .await,
        Err(Error::SessionExpired)
    ));

    let key = Uuid::new_v4();
    let (first, repeated) = tokio::join!(
        fixture.refresh(&fixture.ready, key),
        fixture.refresh(&fixture.ready, key)
    );
    let first = first.unwrap();
    assert_eq!(first, repeated.unwrap());
    assert_ne!(first["refresh_token"], fixture.ready["refresh_token"]);
    assert_eq!(first["family_id"], fixture.ready["family_id"]);
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM miniapp_refresh_tokens")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(count, 2);
    let ciphertext: Vec<u8> =
        sqlx::query_scalar("SELECT result FROM miniapp_refresh_tokens WHERE token_hash=$1")
            .bind(hash(fixture.ready["refresh_token"].as_str().unwrap()))
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert!(
        !ciphertext
            .windows(64)
            .any(|window| window == first["refresh_token"].as_str().unwrap().as_bytes())
    );
    let refreshed_actor = fixture
        .app
        .request_auth
        .authenticate(
            first["access_token"].as_str().unwrap(),
            SessionKind::Miniapp,
        )
        .await
        .unwrap();
    let mut transaction = fixture.pool.begin().await.unwrap();
    linjian_api::miniapp_users::south::adapter::postgres::lock_user(
        &mut transaction,
        refreshed_actor.id,
    )
    .await
    .unwrap();
    linjian_api::miniapp_users::south::adapter::postgres::guard_session(
        &mut transaction,
        &refreshed_actor,
    )
    .await
    .unwrap();
    transaction.commit().await.unwrap();

    assert!(matches!(
        fixture.refresh(&fixture.ready, Uuid::new_v4()).await,
        Err(Error::RefreshReused)
    ));
    assert!(
        fixture
            .app
            .request_auth
            .authenticate(
                first["access_token"].as_str().unwrap(),
                SessionKind::Miniapp
            )
            .await
            .is_err()
    );
    assert!(matches!(
        fixture.refresh(&first, Uuid::new_v4()).await,
        Err(Error::SessionRevoked)
    ));
    let revoked: bool = sqlx::query_scalar(
        "SELECT revoked_at IS NOT NULL FROM miniapp_session_families WHERE id=$1",
    )
    .bind(
        first["family_id"]
            .as_str()
            .unwrap()
            .parse::<Uuid>()
            .unwrap(),
    )
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert!(revoked);
    sqlx::query("UPDATE miniapp_session_families SET expires_at=now()-interval '31 days',idle_expires_at=now()-interval '32 days' WHERE id=$1").bind(first["family_id"].as_str().unwrap().parse::<Uuid>().unwrap()).execute(&fixture.pool).await.unwrap();
    IdentityRepository(fixture.app.pool.clone())
        .cleanup_sessions()
        .await
        .unwrap();
    let remaining: i64 = sqlx::query_scalar("SELECT count(*) FROM miniapp_session_families")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(remaining, 0);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn persistent_sessions_enforce_idle_absolute_expiry_logout_bans_and_http_boundaries() {
    let fixture = Fixture::new().await;
    let family: Uuid = fixture.ready["family_id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    sqlx::query(
        "UPDATE miniapp_session_families SET idle_expires_at=now()-interval '1 second' WHERE id=$1",
    )
    .bind(family)
    .execute(&fixture.pool)
    .await
    .unwrap();
    assert!(matches!(
        fixture.refresh(&fixture.ready, Uuid::new_v4()).await,
        Err(Error::RefreshExpired)
    ));
    sqlx::query("UPDATE miniapp_session_families SET expires_at=now()+interval '1 hour',idle_expires_at=now()+interval '1 hour' WHERE id=$1").bind(family).execute(&fixture.pool).await.unwrap();
    let renewed = fixture
        .refresh(&fixture.ready, Uuid::new_v4())
        .await
        .unwrap();
    assert_eq!(
        renewed["family_expires_at"],
        renewed["refresh_idle_expires_at"]
    );
    assert_eq!(renewed["family_expires_at"], renewed["access_expires_at"]);
    fixture
        .app
        .miniapp_sessions
        .logout_miniapp(Logout {
            refresh_token: fixture.ready["refresh_token"].as_str().unwrap().into(),
        })
        .await
        .unwrap();
    assert!(matches!(
        fixture.refresh(&renewed, Uuid::new_v4()).await,
        Err(Error::SessionRevoked)
    ));

    let account: Uuid = fixture.ready["user"]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let mut connection = fixture.pool.acquire().await.unwrap();
    let renewed =
        IdentityRepository::miniapp_credentials_in(&mut connection, account, "test-session-app")
            .await
            .unwrap();
    drop(connection);
    let revision: i64 =
        sqlx::query_scalar("SELECT revision FROM miniapp_users WHERE account_id=$1")
            .bind(account)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    linjian_api::miniapp_users::south::adapter::postgres::Repository(fixture.pool.clone())
        .status(
            &fixture.root,
            None,
            account,
            StatusInput {
                status: "banned".into(),
                reason: "测试撤销登录".into(),
                revision,
                operation: None,
                ban_id: None,
                duration_seconds: None,
                ban_expires_at: None,
            },
        )
        .await
        .unwrap();
    assert!(matches!(
        fixture.refresh(&renewed, Uuid::new_v4()).await,
        Err(Error::SessionRevoked)
    ));

    let router = linjian_api::http::app_router(fixture.app.clone());
    for extra in [
        Some(("origin", "https://untrusted.example")),
        Some(("cookie", "linjian_session=anything")),
        None,
    ] {
        let mut request = Request::builder()
            .method("POST")
            .uri("/api/v1/auth/miniapp/refresh")
            .header("content-type", "application/vnd.api+json");
        if let Some((name, value)) = extra {
            request = request.header(name, value);
        }
        let body = json!({"data":{"type":"sessions","attributes":{"refresh_token":"a".repeat(64),"request_key":Uuid::new_v4()}}});
        let response = router
            .clone()
            .oneshot(request.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        assert_eq!(response.headers()["cache-control"], "no-store");
        assert_eq!(
            response.status(),
            if extra.is_some() {
                StatusCode::FORBIDDEN
            } else {
                StatusCode::UNAUTHORIZED
            }
        );
    }
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn persistent_session_baseline_rejects_unlinked_sessions_and_preserves_data_on_repeat() {
    let admin = PgPool::connect(&std::env::var("LINJIAN_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("session_migration_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let account = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO accounts(id,username,display_name) VALUES($1,'migration-user','迁移测试')",
    )
    .bind(account)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,account_id,csrf,expires_at,kind,login_origin) VALUES('browser',$1,'csrf',now()+interval '8 hours','admin_browser','https://admin.example.com')")
        .bind(account).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO miniapp_onboarding_attempts(token_hash,app_id,openid) VALUES('old-onboarding','app','openid')")
        .execute(&pool).await.unwrap();
    database::migrate(&pool).await.unwrap();
    database::migrate(&pool).await.unwrap();
    let sessions: Vec<String> = sqlx::query_scalar("SELECT token_hash FROM sessions")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(sessions, vec!["browser"]);
    let attempts: i64 = sqlx::query_scalar("SELECT count(*) FROM miniapp_onboarding_attempts")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(attempts, 1);
    let error = sqlx::query("INSERT INTO sessions(token_hash,account_id,csrf,expires_at,kind) VALUES('unlinked',$1,'csrf',now()+interval '2 hours','miniapp')")
        .bind(account).execute(&pool).await.unwrap_err();
    assert_eq!(
        error.as_database_error().unwrap().constraint(),
        Some("sessions_family_kind")
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

#[test]
fn persistent_session_secrets_are_not_part_of_offline_snapshots() {
    for table in [
        "sessions",
        "miniapp_session_families",
        "miniapp_refresh_tokens",
    ] {
        assert!(!migration::TABLES.contains(&table));
    }
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn persistent_sessions_reauthenticate_only_expired_matching_identity_and_preserve_logout_lineage()
 {
    use linjian_api::identity::domain::miniapp::Reauthenticate;
    let fixture = Fixture::new().await;
    let family: Uuid = fixture.ready["family_id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let key = Uuid::new_v4();
    let command = || Reauthenticate {
        refresh_token: fixture.ready["refresh_token"].as_str().unwrap().into(),
        request_key: key,
        code: "fresh-code-verified-in-http-adapter".into(),
    };
    assert!(matches!(
        fixture
            .app
            .miniapp_sessions
            .reauthenticate_miniapp(command(), "test-session-app", "other-openid")
            .await,
        Err(Error::Policy("miniapp_identity_changed"))
    ));
    assert!(matches!(
        fixture
            .app
            .miniapp_sessions
            .reauthenticate_miniapp(command(), "test-session-app", "session-openid")
            .await,
        Err(Error::RefreshExpired)
    ));
    sqlx::query(
        "UPDATE miniapp_session_families SET idle_expires_at=now()-interval '1 second' WHERE id=$1",
    )
    .bind(family)
    .execute(&fixture.pool)
    .await
    .unwrap();
    let renewed = fixture
        .app
        .miniapp_sessions
        .reauthenticate_miniapp(command(), "test-session-app", "session-openid")
        .await
        .unwrap();
    assert_ne!(renewed["family_id"], fixture.ready["family_id"]);
    assert_eq!(
        renewed,
        fixture
            .app
            .miniapp_sessions
            .reauthenticate_miniapp(command(), "test-session-app", "session-openid")
            .await
            .unwrap()
    );
    assert!(matches!(
        fixture.refresh(&fixture.ready, Uuid::new_v4()).await,
        Err(Error::SessionRevoked)
    ));
    fixture
        .app
        .miniapp_sessions
        .logout_miniapp(Logout {
            refresh_token: fixture.ready["refresh_token"].as_str().unwrap().into(),
        })
        .await
        .unwrap();
    assert!(matches!(
        fixture.refresh(&renewed, Uuid::new_v4()).await,
        Err(Error::SessionRevoked)
    ));
    assert!(matches!(
        fixture
            .app
            .miniapp_sessions
            .reauthenticate_miniapp(command(), "test-session-app", "session-openid")
            .await,
        Err(Error::SessionRevoked)
    ));
    fixture.close().await;
}
