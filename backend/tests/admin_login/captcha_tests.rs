use super::*;
use linjian_api::business::Error;

async fn request(
    router: &axum::Router,
    origin: Option<&str>,
    attributes: Value,
    challenge: bool,
) -> axum::response::Response {
    let (path, kind) = if challenge {
        ("/api/v1/auth/admin-login-captchas", "admin-login-captchas")
    } else {
        ("/api/v1/auth/sessions", "sessions")
    };
    let mut builder = Request::builder()
        .method("POST")
        .uri(path)
        .header("content-type", "application/vnd.api+json");
    if let Some(origin) = origin {
        builder = builder.header("origin", origin);
    }
    router
        .clone()
        .oneshot(
            builder
                .body(Body::from(
                    json!({"data":{"type":kind,"attributes":attributes}}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap()
}

fn input(token: &str, code: Value, password: &str) -> Value {
    json!({"username":"operator","password":password,"captcha_id":token,"captcha_code":code})
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn admin_captchas_are_private_single_use_origin_bound_and_rate_limited() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("admin_captcha_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), options(&pool).await);
    let password = "test-password-at-least-12";
    app.managed_accounts
        .bootstrap("operator", "运营", password, true)
        .await
        .unwrap();
    let router = linjian_api::http::app_router(app.clone());
    let origin = "http://localhost:5173";

    for origin in [None, Some("https://untrusted.example")] {
        let response = request(&router, origin, json!({}), true).await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert_eq!(response.headers()["cache-control"], "no-store");
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema() AND table_name IN ('admin_login_captchas','admin_login_captcha_rate_limits')")
        .fetch_one(&pool).await.unwrap();
    assert_eq!(count, 0);
    let response = request(&router, Some(origin), json!({}), true).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["cache-control"], "no-store");
    assert!(response.headers().get("set-cookie").is_none());
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 65536).await.unwrap()).unwrap();
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../api-contract/fixtures/admin-login-captcha.json"
    ))
    .unwrap();
    assert_eq!(body["data"]["type"], fixture["data"]["type"]);
    let fields = body["data"]["attributes"].as_object().unwrap();
    assert_eq!(
        fields.len(),
        fixture["data"]["attributes"].as_object().unwrap().len()
    );
    assert!(fields.contains_key("expires_at"));
    assert!(
        fields["image_data_url"]
            .as_str()
            .unwrap()
            .starts_with("data:image/png;base64,")
    );
    assert!(linjian_api::identity::domain::captcha::valid_token(
        body["data"]["id"].as_str().unwrap()
    ));

    assert_failure(
        request(
            &router,
            Some(origin),
            json!({"username":"operator","password":password}),
            false,
        )
        .await,
        StatusCode::UNPROCESSABLE_ENTITY,
        "captcha_required",
    )
    .await;
    for (code, expected) in [
        (json!("A7K8"), "captcha_invalid"),
        (Value::Null, "captcha_required"),
        (json!(""), "captcha_required"),
        (json!("AAAAA"), "captcha_invalid"),
    ] {
        let token = captcha(&pool, origin).await;
        assert_failure(
            request(&router, Some(origin), input(&token, code, password), false).await,
            StatusCode::UNPROCESSABLE_ENTITY,
            expected,
        )
        .await;
        assert_failure(
            request(
                &router,
                Some(origin),
                input(&token, json!("A7K9"), password),
                false,
            )
            .await,
            StatusCode::UNPROCESSABLE_ENTITY,
            "captcha_invalid",
        )
        .await;
    }
    let failures: i64 = sqlx::query_scalar("SELECT count(*) FROM login_attempts")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(failures, 0);
    let token = captcha(&pool, origin).await;
    assert_failure(
        request(
            &router,
            Some("https://untrusted.example"),
            input(&token, json!("A7K9"), password),
            false,
        )
        .await,
        StatusCode::FORBIDDEN,
        "forbidden",
    )
    .await;
    let engine = options(&pool).await.admin_captcha;
    assert!(
        engine
            .consume_captcha(&token, "https://different-origin.example")
            .await
            .unwrap()
            .is_none()
    );
    assert_failure(
        request(
            &router,
            Some(origin),
            input(&token, json!("A7K9"), "incorrect-password"),
            false,
        )
        .await,
        StatusCode::UNAUTHORIZED,
        "invalid_credentials",
    )
    .await;
    assert_failure(
        request(
            &router,
            Some(origin),
            input(&token, json!("A7K9"), password),
            false,
        )
        .await,
        StatusCode::UNPROCESSABLE_ENTITY,
        "captcha_invalid",
    )
    .await;

    let token = captcha(&pool, origin).await;
    let second = linjian_api::http::app_router(bootstrap::build_application(
        pool.clone(),
        options(&pool).await,
    ));
    let (first, second) = tokio::join!(
        request(
            &router,
            Some(origin),
            input(&token, json!("a7k9"), password),
            false
        ),
        request(
            &second,
            Some(origin),
            input(&token, json!("a7k9"), password),
            false
        )
    );
    let mut statuses = [first.status().as_u16(), second.status().as_u16()];
    statuses.sort();
    assert_eq!(statuses, [200, 422]);
    let sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(sessions, 1);

    for _ in 0..30 {
        let _ = engine.captcha_limit("issue", "unknown-peer", 30).await;
    }
    let response = request(&router, Some(origin), json!({}), true).await;
    assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
    assert!(
        response.headers()["retry-after"]
            .to_str()
            .unwrap()
            .parse::<u64>()
            .unwrap()
            > 0
    );
    assert_eq!(response.headers()["cache-control"], "no-store");
    let subject = Uuid::new_v4().to_string();
    let (first, second) = tokio::join!(
        engine.captcha_limit("test", &subject, 1),
        engine.captcha_limit("test", &subject, 1)
    );
    assert_eq!(usize::from(first.is_ok()) + usize::from(second.is_ok()), 1);
    assert!(matches!(
        first.err().or(second.err()),
        Some(Error::CaptchaRateLimited(_))
    ));

    sqlx::query("ALTER TABLE accounts RENAME TO unavailable_accounts")
        .execute(&pool)
        .await
        .unwrap();
    assert_failure(
        request(
            &router,
            Some(origin),
            input(&linjian_api::business::secret(), json!("A7K9"), password),
            false,
        )
        .await,
        StatusCode::UNPROCESSABLE_ENTITY,
        "captcha_invalid",
    )
    .await;
    let response = request(&router, Some(origin), json!({}), true).await;
    assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
    let fresh = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let fresh_router = linjian_api::http::app_router(fresh);
    assert_eq!(
        request(&fresh_router, Some(origin), json!({}), true)
            .await
            .status(),
        StatusCode::OK
    );

    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
