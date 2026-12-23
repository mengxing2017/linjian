use crate::{PgPool, Uuid, bootstrap, database, isolated, json};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;

fn input(
    revision: i64,
    site_name: Option<&str>,
    logo_asset_id: Option<Uuid>,
) -> linjian_api::site::domain::SiteSettingsInput {
    serde_json::from_value(json!({
        "revision": revision,
        "site_name": site_name,
        "logo_asset_id": logo_asset_id,
        "miniapp_login_background_asset_id": null,
        "title_subtitle": null,
        "login_intro": null,
        "icp_number": null,
        "police_number": null,
        "police_url": null,
        "copyright_owner": null,
        "copyright_start_year": null,
        "copyright_end_mode": null,
        "copyright_end_year": null,
        "copyright_notice": null
    }))
    .unwrap()
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn site_settings_are_public_atomic_and_platform_only() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("site_settings_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());

    let initial = app.site.public().await.unwrap();
    assert_eq!(initial.revision, 0);
    assert_eq!(initial.site_name, None);

    // Exercise the HTTP middleware as well as the repository before any Logo exists.
    let response = linjian_api::http::app_router(app.clone())
        .oneshot(
            Request::builder()
                .uri("/api/v1/site-settings")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), 64 * 1024)
        .await
        .unwrap();
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&body).unwrap(),
        serde_json::from_str::<serde_json::Value>(include_str!(
            "../../../api-contract/fixtures/site-settings-public-empty.json"
        ))
        .unwrap()
    );

    let root = app
        .managed_accounts
        .bootstrap("site-root", "站点管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (session_token, actor) = IdentityRepository(app.pool.clone())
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
            "站点校",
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
    let school_admin = Uuid::new_v4();
    sqlx::query("INSERT INTO accounts(id,username,display_name,password_hash,platform_admin) VALUES($1,'site-school-admin','学校管理员','unused',false)")
        .bind(school_admin)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO school_memberships(school_id,account_id,role) VALUES($1,$2,'admin')")
        .bind(school)
        .bind(school_admin)
        .execute(&pool)
        .await
        .unwrap();
    let non_platform: linjian_api::business::Actor = serde_json::from_value(json!({
        "id":school_admin,"username":"site-school-admin","display_name":"学校管理员",
        "platform_admin":false,"bound_school_id":null,
        "grants":[{"school_id":school,"role":"admin"}]
    }))
    .unwrap();
    assert!(app.site.admin(&non_platform).await.is_err());
    assert!(
        app.site
            .update(&non_platform, input(0, Some("不应保存"), None))
            .await
            .is_err()
    );

    let mut identity_writer = pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
        .bind(root)
        .fetch_one(&mut *identity_writer)
        .await
        .unwrap();
    tokio::time::timeout(
        std::time::Duration::from_millis(750),
        app.site.admin(&actor),
    )
    .await
    .expect("site GET must not wait for identity writers")
    .unwrap();
    identity_writer.rollback().await.unwrap();
    let (_, stale_actor) = IdentityRepository(app.pool.clone())
        .session(
            root,
            linjian_api::business::SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    sqlx::query("DELETE FROM sessions WHERE token_hash=$1")
        .bind(&stale_actor.session_hash)
        .execute(&pool)
        .await
        .unwrap();
    assert!(app.site.admin(&stale_actor).await.is_err());

    let saved = app
        .site
        .update(&actor, input(0, Some("示例校园"), None))
        .await
        .unwrap();
    assert_eq!(saved.revision, 1);
    let public = app.site.public().await.unwrap();
    assert_eq!(public.site_name.as_deref(), Some("示例校园"));
    assert_eq!(public.revision, 1);

    let repeated = app
        .site
        .update(&actor, input(1, Some("示例校园"), None))
        .await
        .unwrap();
    assert_eq!(repeated.revision, 1);
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM audit_events WHERE action='site.settings.update'"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        1
    );

    let mut bytes = Vec::new();
    image::DynamicImage::new_rgb8(128, 128)
        .write_to(
            &mut std::io::Cursor::new(&mut bytes),
            image::ImageFormat::Png,
        )
        .unwrap();
    let uploaded = app
        .media
        .0
        .upload(
            &actor,
            None,
            "operation_artwork",
            bytes.clone(),
            Uuid::new_v4(),
        )
        .await
        .unwrap();
    let logo: Uuid = uploaded["id"].as_str().unwrap().parse().unwrap();
    let preparation = app.site.prepare_logo(&actor, logo).await.unwrap();
    assert_eq!(preparation["variants"].as_array().unwrap().len(), 3);
    assert!(app.site.prepare_logo(&non_platform, logo).await.is_err());
    let preparation_router = linjian_api::http::app_router(app.clone());
    for (origin, csrf, expected) in [
        ("http://localhost:5173", "", StatusCode::FORBIDDEN),
        (
            "https://other.test",
            actor.csrf.as_str(),
            StatusCode::FORBIDDEN,
        ),
        ("http://localhost:5173", actor.csrf.as_str(), StatusCode::OK),
    ] {
        let response = preparation_router.clone().oneshot(Request::builder().method("POST")
            .uri("/api/v1/platform/site-logo-preparations")
            .header("Cookie", format!("linjian_session={session_token}"))
            .header("Origin", origin).header("X-CSRF-Token", csrf)
            .header("Content-Type", "application/vnd.api+json")
            .body(Body::from(json!({"data":{"type":"site-logo-preparations","attributes":{"logo_asset_id":logo}}}).to_string())).unwrap()).await.unwrap();
        assert_eq!(response.status(), expected);
    }
    let mini_hash: String =
        sqlx::query_scalar("SELECT miniapp_hash FROM site_logo_preparations WHERE asset_id=$1")
            .bind(logo)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(
        app.site
            .logo_variant(&mini_hash, "miniapp.png")
            .await
            .is_err()
    );
    let with_logo = app
        .site
        .update(&actor, input(1, Some("示例校园"), Some(logo)))
        .await
        .unwrap();
    assert_eq!(with_logo.revision, 2);
    let public_logo = app.site.public().await.unwrap();
    assert_eq!(public_logo.logo_url, public_logo.web_logo_url);
    assert_eq!(
        public_logo.miniapp_logo_url.as_deref(),
        Some(format!("/api/v1/site-branding/logos/{mini_hash}/miniapp.png").as_str())
    );
    let (_, small) = app
        .site
        .logo_variant(&mini_hash, "miniapp.png")
        .await
        .unwrap();
    assert!(small.len() <= 32768);
    assert_eq!(image::load_from_memory(&small).unwrap().width(), 128);
    let (mime, stored) = app.site.logo().await.unwrap();
    assert_eq!(mime, "image/png");
    assert_eq!(image::load_from_memory(&stored).unwrap().width(), 256);
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use tower::ServiceExt;
    let router = linjian_api::http::app_router(app.clone());
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(public_logo.miniapp_logo_url.as_ref().unwrap())
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers()["cache-control"],
        "public, max-age=31536000, immutable"
    );
    let etag = response.headers()["etag"].clone();
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(public_logo.miniapp_logo_url.as_ref().unwrap())
                .header("If-None-Match", etag)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_MODIFIED);
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/site-settings")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.headers()["cache-control"], "public, max-age=30");
    let response = router
        .oneshot(
            Request::builder()
                .uri("/api/v1/site-settings")
                .header("If-None-Match", response.headers()["etag"].clone())
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_MODIFIED);
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM file_asset_references WHERE object_type='site_settings'"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        1
    );

    assert!(
        matches!(
            app.site
                .update(&actor, input(0, Some("旧版本"), None))
                .await
                .unwrap_err(),
            linjian_api::business::Error::Conflict
        ),
        "stale revisions must not overwrite the current value"
    );

    let cleared = app.site.update(&actor, input(2, None, None)).await.unwrap();
    assert_eq!(cleared.revision, 3);
    assert_eq!(app.site.public().await.unwrap().site_name, None);
    assert_eq!(app.site.public().await.unwrap().logo_url, None);
    assert_eq!(app.site.public().await.unwrap().miniapp_logo_url, None);
    assert!(
        app.site
            .logo_variant(&mini_hash, "miniapp.png")
            .await
            .is_ok()
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM file_asset_references WHERE object_type='site_settings'"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        0
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0,
        "site settings must never create source events"
    );

    let mut background_input = input(3, None, Some(logo));
    background_input.miniapp_login_background_asset_id = Some(logo);
    let configured = app.site.update(&actor, background_input).await.unwrap();
    assert_eq!(configured.revision, 4);
    assert_eq!(
        app.site
            .public()
            .await
            .unwrap()
            .miniapp_login_background_url
            .as_deref(),
        Some("/api/v1/site-branding/miniapp-login-background?v=4")
    );
    let (mime, cover) = app.site.miniapp_login_background().await.unwrap();
    assert_eq!(mime, "image/png");
    assert_eq!(cover, bytes);
    let mut background_only = input(4, None, None);
    background_only.miniapp_login_background_asset_id = Some(logo);
    app.site.update(&actor, background_only).await.unwrap();
    let references: i64 = sqlx::query_scalar("SELECT count(*) FROM file_asset_references WHERE asset_id=$1 AND object_type='site_settings'")
        .bind(logo).fetch_one(&pool).await.unwrap();
    assert_eq!(
        references, 1,
        "clearing the logo must retain the background reference"
    );
    assert!(app.site.miniapp_login_background().await.is_ok());
    app.site.update(&actor, input(5, None, None)).await.unwrap();
    assert!(app.site.miniapp_login_background().await.is_err());
    let references: i64 = sqlx::query_scalar("SELECT count(*) FROM file_asset_references WHERE asset_id=$1 AND object_type='site_settings'")
        .bind(logo).fetch_one(&pool).await.unwrap();
    assert_eq!(references, 0);

    let configured = app
        .site
        .update(&actor, input(6, Some("名称一"), Some(logo)))
        .await
        .unwrap();
    let renamed = app
        .site
        .update(&actor, input(7, Some("名称二"), Some(logo)))
        .await
        .unwrap();
    assert_eq!(configured.miniapp_logo_url, renamed.miniapp_logo_url);
    assert_eq!(configured.web_logo_url, renamed.web_logo_url);
    assert_eq!(configured.web_logo_large_url, renamed.web_logo_large_url);

    let mut invalid_bytes = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(64, 64)
        .write_to(&mut invalid_bytes, image::ImageFormat::Png)
        .unwrap();
    let invalid = app
        .media
        .0
        .upload(
            &actor,
            None,
            "operation_artwork",
            invalid_bytes.into_inner(),
            Uuid::new_v4(),
        )
        .await
        .unwrap();
    let invalid: Uuid = invalid["id"].as_str().unwrap().parse().unwrap();
    assert!(app.site.prepare_logo(&actor, invalid).await.is_err());
    assert!(
        app.site
            .update(&actor, input(8, Some("不得生效"), Some(invalid)))
            .await
            .is_err()
    );
    assert_eq!(app.site.public().await.unwrap().revision, 8);
    assert_eq!(
        app.site.public().await.unwrap().site_name.as_deref(),
        Some("名称二")
    );

    sqlx::query("UPDATE site_settings SET logo_asset_id=$1 WHERE singleton")
        .bind(invalid)
        .execute(&pool)
        .await
        .unwrap();
    let legacy = app
        .site
        .update(&actor, input(8, Some("旧图仍可改名称"), Some(invalid)))
        .await
        .unwrap();
    assert_eq!(legacy.revision, 9);
    assert!(legacy.miniapp_logo_url.is_none());

    app.site
        .update(&actor, input(9, Some("清理保护"), Some(logo)))
        .await
        .unwrap();
    assert!(
        sqlx::query("DELETE FROM site_logo_variants WHERE hash=$1 AND variant='miniapp'")
            .bind(&mini_hash)
            .execute(&pool)
            .await
            .is_err()
    );
    app.site
        .update(&actor, input(10, None, None))
        .await
        .unwrap();
    sqlx::query(
        "UPDATE site_logo_preparations SET created_at=now()-interval '2 days' WHERE asset_id=$1",
    )
    .bind(logo)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE site_logo_variants SET created_at=now()-interval '32 days',last_published_at=now()-interval '31 days'")
        .execute(&pool).await.unwrap();
    let mut binding = pool.begin().await.unwrap();
    sqlx::query("SELECT asset_id FROM site_logo_preparations WHERE asset_id=$1 FOR KEY SHARE")
        .bind(logo)
        .execute(&mut *binding)
        .await
        .unwrap();
    sqlx::query("UPDATE site_settings SET logo_asset_id=$1 WHERE singleton")
        .bind(logo)
        .execute(&mut *binding)
        .await
        .unwrap();
    let mut cleanup = pool.begin().await.unwrap();
    linjian_api::site::south::adapter::postgres::cleanup_logos(&mut cleanup, 100)
        .await
        .unwrap();
    cleanup.commit().await.unwrap();
    binding.commit().await.unwrap();
    let preparations: i64 =
        sqlx::query_scalar("SELECT count(*) FROM site_logo_preparations WHERE asset_id=$1")
            .bind(logo)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        preparations, 1,
        "cleanup must skip a logo being bound by an in-flight transaction"
    );
    assert!(app.site.public().await.unwrap().miniapp_logo_url.is_some());
    app.site
        .update(&actor, input(11, None, None))
        .await
        .unwrap();
    let mut cleanup = pool.begin().await.unwrap();
    linjian_api::site::south::adapter::postgres::cleanup_logos(&mut cleanup, 100)
        .await
        .unwrap();
    cleanup.commit().await.unwrap();
    let variants: i64 = sqlx::query_scalar("SELECT count(*) FROM site_logo_variants")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        variants, 0,
        "unreferenced variants expire only after their publication retention"
    );

    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
