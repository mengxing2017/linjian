use crate::{
    Body, PgPool, Request, ServiceExt, StatusCode, Uuid, Value, bootstrap, database,
    isolated_with_connections, json, to_bytes,
};
use linjian_api::{business::SessionKind, onboarding::domain::Command};

fn command(value: Value) -> Command {
    serde_json::from_value(value).unwrap()
}

fn image() -> Vec<u8> {
    let mut input = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(128, 96, |x, y| {
        let mut value = x.wrapping_mul(73_856_093) ^ y.wrapping_mul(19_349_663);
        value ^= value.wrapping_shl(13);
        value ^= value.wrapping_shr(17);
        value ^= value.wrapping_shl(5);
        image::Rgb([value as u8, (value >> 8) as u8, (value >> 16) as u8])
    }))
    .write_to(&mut input, image::ImageFormat::Png)
    .unwrap();
    input.into_inner()
}

async fn upload(
    router: &axum::Router,
    ticket: &str,
    key: Uuid,
    bytes: Vec<u8>,
) -> (StatusCode, Value) {
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/miniapp/onboarding/avatar-assets")
                .header("X-Linjian-Onboarding-Ticket", ticket)
                .header("Idempotency-Key", key.to_string())
                .header("Content-Type", "application/octet-stream")
                .body(Body::from(bytes))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    assert_eq!(response.headers().get("cache-control").unwrap(), "no-store");
    let bytes = to_bytes(response.into_body(), 512 * 1024).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn onboarding_avatar_capability_is_confirmed_private_idempotent_and_bounded() {
    avatar_capability(5).await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn onboarding_avatar_completes_with_one_pool_connection() {
    tokio::time::timeout(std::time::Duration::from_secs(90), avatar_capability(1))
        .await
        .expect("avatar upload must not acquire another connection while holding FileLock");
}

async fn avatar_capability(maximum: u32) {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("onboarding_avatar_{}", Uuid::new_v4().simple());
    let pool = isolated_with_connections(&admin, &schema, maximum).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let router = linjian_api::http::app_router(app.clone());
    let root = app
        .managed_accounts
        .bootstrap("avatar-root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, actor) = linjian_api::identity::south::adapter::postgres::Repository(app.pool.clone())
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
            "头像学校",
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
    let started = app
        .onboarding
        .start("avatar-app", "avatar-first")
        .await
        .unwrap();
    let ticket = started["ticket"].as_str().unwrap();
    let input = image();
    assert!(
        input.len() > 16_384,
        "binary upload must bypass the JSON body limit"
    );
    let key = Uuid::new_v4();
    assert_ne!(
        upload(&router, ticket, key, input.clone()).await.0,
        StatusCode::OK
    );
    assert_ne!(
        upload(&router, &"f".repeat(64), key, input.clone()).await.0,
        StatusCode::OK
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM file_assets WHERE purpose='avatar'")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    app.onboarding
        .command("confirm", command(json!({"ticket":ticket})))
        .await
        .unwrap();
    let origin = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/miniapp/onboarding/avatar-assets")
                .header("Origin", "http://localhost:5173")
                .header("X-Linjian-Onboarding-Ticket", ticket)
                .header("Idempotency-Key", key.to_string())
                .body(Body::from(input.clone()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(origin.status(), StatusCode::FORBIDDEN);
    let (status, uploaded) = upload(&router, ticket, key, input.clone()).await;
    assert!(status.is_success(), "{status}: {uploaded}");
    let asset: Uuid = uploaded["data"]["id"].as_str().unwrap().parse().unwrap();
    let (status, replay) = upload(&router, ticket, key, input.clone()).await;
    assert!(status.is_success());
    assert_eq!(uploaded, replay);
    assert_eq!(
        upload(&router, ticket, key, b"changed".to_vec()).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT sum(decode_attempts)::bigint FROM miniapp_onboarding_avatar_uploads"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        1
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM file_assets WHERE purpose='avatar'")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );

    // Neither another onboarding attempt nor anonymous normal avatar GET can
    // consume the first account's privately staged picture.
    let other = app
        .onboarding
        .start("avatar-app", "avatar-other")
        .await
        .unwrap();
    let other_ticket = other["ticket"].as_str().unwrap();
    app.onboarding
        .command("confirm", command(json!({"ticket":other_ticket})))
        .await
        .unwrap();
    let complete = |ticket: &str, key: Uuid, asset: Uuid| {
        command(json!({
            "ticket":ticket,"school_id":school,"request_key":key,
            "profile":{"nickname":"自己的昵称","avatar":{"kind":"uploaded","asset_id":asset}}
        }))
    };
    assert!(
        app.onboarding
            .command("complete", complete(other_ticket, Uuid::new_v4(), asset))
            .await
            .is_err()
    );
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/miniapp/avatar-assets/{asset}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let ready = app
        .onboarding
        .command("complete", complete(ticket, Uuid::new_v4(), asset))
        .await
        .unwrap();
    assert_eq!(ready["state"], "ready");
    let account: Uuid = ready["user"]["id"].as_str().unwrap().parse().unwrap();
    let bound: Uuid =
        sqlx::query_scalar("SELECT avatar_asset_id FROM miniapp_users WHERE account_id=$1")
            .bind(account)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(bound, asset);
    assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM file_asset_references WHERE asset_id=$1 AND object_type='miniapp_users' AND object_id=$2").bind(asset).bind(account).fetch_one(&pool).await.unwrap(), 1);
    assert!(
        !upload(&router, ticket, Uuid::new_v4(), input.clone())
            .await
            .0
            .is_success()
    );

    // Consent updates invalidate upload permission until re-confirmed.
    app.legal_documents
        .save(&actor, "privacy_policy", 0, Some("头像隐私说明".into()))
        .await
        .unwrap();
    assert!(
        !upload(&router, other_ticket, Uuid::new_v4(), input.clone())
            .await
            .0
            .is_success()
    );
    app.onboarding.command("confirm", command(json!({"ticket":other_ticket,"acceptances":[{"kind":"privacy_policy","revision":1}]}))).await.unwrap();

    // Invalid bytes count before decoding, including retries of the same key.
    let invalid_key = Uuid::new_v4();
    for _ in 0..10 {
        assert!(
            !upload(&router, other_ticket, invalid_key, b"not an image".to_vec())
                .await
                .0
                .is_success()
        );
    }
    assert_eq!(
        upload(&router, other_ticket, Uuid::new_v4(), input.clone())
            .await
            .0,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(sqlx::query_scalar::<_, i64>("SELECT decode_attempts::bigint FROM miniapp_onboarding_avatar_uploads WHERE request_key=$1").bind(invalid_key).fetch_one(&pool).await.unwrap(), 10);

    let cancelled = app
        .onboarding
        .start("avatar-app", "avatar-cancelled")
        .await
        .unwrap();
    let cancelled_ticket = cancelled["ticket"].as_str().unwrap();
    app.onboarding.command("confirm", command(json!({"ticket":cancelled_ticket,"acceptances":[{"kind":"privacy_policy","revision":1}]}))).await.unwrap();
    app.onboarding
        .command("cancel", command(json!({"ticket":cancelled_ticket})))
        .await
        .unwrap();
    assert!(
        !upload(&router, cancelled_ticket, Uuid::new_v4(), input.clone())
            .await
            .0
            .is_success()
    );
    let expired = app
        .onboarding
        .start("avatar-app", "avatar-expired")
        .await
        .unwrap();
    let expired_ticket = expired["ticket"].as_str().unwrap();
    app.onboarding.command("confirm", command(json!({"ticket":expired_ticket,"acceptances":[{"kind":"privacy_policy","revision":1}]}))).await.unwrap();
    sqlx::query("UPDATE miniapp_onboarding_attempts SET expires_at=now()-interval '1 second' WHERE token_hash=$1").bind(linjian_api::business::hash(expired_ticket)).execute(&pool).await.unwrap();
    assert!(
        !upload(&router, expired_ticket, Uuid::new_v4(), input)
            .await
            .0
            .is_success()
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
