use crate::{
    Body, PgPool, Request, ServiceExt, StatusCode, Uuid, Value, bootstrap, database, isolated,
    json, to_bytes,
};

async fn login(
    router: &axum::Router,
    username: &str,
    password: &str,
    origin: &str,
) -> axum::response::Response {
    router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/sessions")
                .header("content-type", "application/vnd.api+json")
                .header("origin", origin)
                .body(Body::from(
                    json!({"data":{"type":"sessions","attributes":{
                        "username":username,"password":password
                    }}})
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn assert_failure(response: axum::response::Response, status: StatusCode, code: &str) {
    assert_eq!(response.status(), status);
    assert!(response.headers().get("set-cookie").is_none());
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(body["errors"][0]["code"], code);
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn admin_login_distinguishes_accounts_credentials_limits_and_service_errors() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("admin_login_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let password = "test-password-at-least-12";
    let account_id = app
        .identity
        .bootstrap("operator", "运营", password, true)
        .await
        .unwrap();
    let router = linjian_api::http::app_router(app.clone());
    let origin = "http://localhost:5173";

    assert_failure(
        login(&router, "missing-user", password, origin).await,
        StatusCode::UNAUTHORIZED,
        "user_not_found",
    )
    .await;
    assert_failure(
        login(&router, "operator", "incorrect-password", origin).await,
        StatusCode::UNAUTHORIZED,
        "invalid_credentials",
    )
    .await;
    assert_failure(
        login(&router, "operator", password, "https://untrusted.example").await,
        StatusCode::FORBIDDEN,
        "forbidden",
    )
    .await;
    let response = login(&router, "operator", password, origin).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert!(response.headers().get("set-cookie").is_some());
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(
        body["data"]["attributes"]["user"]["id"],
        account_id.to_string()
    );
    assert!(
        body["data"]["attributes"]["csrf"]
            .as_str()
            .is_some_and(|csrf| !csrf.is_empty())
    );

    let inactive = app
        .identity
        .bootstrap("inactive-user", "已停用", password, false)
        .await
        .unwrap();
    sqlx::query("UPDATE accounts SET active=false WHERE id=$1")
        .bind(inactive)
        .execute(&pool)
        .await
        .unwrap();
    let no_password = app
        .identity
        .bootstrap("no-password", "无密码", password, false)
        .await
        .unwrap();
    sqlx::query("UPDATE accounts SET password_hash=NULL WHERE id=$1")
        .bind(no_password)
        .execute(&pool)
        .await
        .unwrap();
    let (_, actor) = app
        .identity
        .0
        .session(
            account_id,
            linjian_api::business::SessionKind::AdminBrowser,
            Some(origin),
        )
        .await
        .unwrap();
    let school = app
        .schools
        .create(&actor, "登录测试学校", 23.1, 113.3)
        .await
        .unwrap();
    let school_id: Uuid = school["id"].as_str().unwrap().parse().unwrap();
    sqlx::query("INSERT INTO accounts(id,username,display_name,account_kind,bound_school_id) VALUES($1,'simulated-user','模拟用户','simulated',$2)")
        .bind(Uuid::new_v4()).bind(school_id).execute(&pool).await.unwrap();
    for username in ["inactive-user", "no-password", "simulated-user"] {
        assert_failure(
            login(&router, username, password, origin).await,
            StatusCode::FORBIDDEN,
            "account_unavailable",
        )
        .await;
        assert!(app.identity.0.account(username).await.unwrap().is_none());
    }

    for attempt in 0..11 {
        let response = login(&router, "rate-limited-user", password, origin).await;
        let (status, code) = if attempt < 10 {
            (StatusCode::UNAUTHORIZED, "user_not_found")
        } else {
            (StatusCode::TOO_MANY_REQUESTS, "rate_limited")
        };
        assert_failure(response, status, code).await;
    }

    let broken = app
        .identity
        .bootstrap("broken-hash", "异常密码记录", password, false)
        .await
        .unwrap();
    sqlx::query("UPDATE accounts SET password_hash='invalid-hash' WHERE id=$1")
        .bind(broken)
        .execute(&pool)
        .await
        .unwrap();
    assert_failure(
        login(&router, "broken-hash", password, origin).await,
        StatusCode::SERVICE_UNAVAILABLE,
        "unavailable",
    )
    .await;

    sqlx::raw_sql("CREATE FUNCTION reject_login_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test session failure'; END; $$; CREATE TRIGGER reject_login_session BEFORE INSERT ON sessions FOR EACH ROW EXECUTE FUNCTION reject_login_session()")
        .execute(&pool).await.unwrap();
    assert_failure(
        login(&router, "operator", password, origin).await,
        StatusCode::INTERNAL_SERVER_ERROR,
        "internal",
    )
    .await;
    sqlx::query("ALTER TABLE accounts RENAME TO unavailable_accounts")
        .execute(&pool)
        .await
        .unwrap();
    assert_failure(
        login(&router, "operator", password, origin).await,
        StatusCode::INTERNAL_SERVER_ERROR,
        "internal",
    )
    .await;

    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
