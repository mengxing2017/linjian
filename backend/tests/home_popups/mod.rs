use crate::operations_fixture::Command;
use crate::{
    Body, PgPool, Request, ServiceExt, StatusCode, Uuid, Value, bootstrap, database, isolated,
    json, to_bytes,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Error, SessionKind},
    operations::domain::home_popups::Command as Popup,
};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn home_popup_artwork_upload_accepts_create_and_update_contexts_after_migration() {
    let admin = PgPool::connect(&std::env::var("LINJIAN_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("popup_artwork_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::MIGRATOR.run_to(37, &pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let account = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let origin = "http://localhost:5173";
    let (token, root) = IdentityRepository(app.pool.clone())
        .session(account, SessionKind::AdminBrowser, Some(origin))
        .await
        .unwrap();
    let school = app
        .schools
        .create(
            &root,
            "弹窗素材学校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap();
    let school_id = school["id"].as_str().unwrap().parse::<Uuid>().unwrap();
    let qr = qrcode::QrCode::new(b"Linjian popup artwork fixture").unwrap();
    let mut png = std::io::Cursor::new(Vec::new());
    qr.render::<image::Luma<u8>>()
        .min_dimensions(288, 288)
        .build()
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let bytes = png.into_inner();
    let router = linjian_api::http::app_router(app);
    let upload = |context| {
        router.clone().oneshot(
            Request::post(format!(
                "/api/v1/schools/{school_id}/resource-artwork?context={context}&usage=qr_code"
            ))
            .header("Content-Type", "application/octet-stream")
            .header("Cookie", format!("linjian_session={token}"))
            .header("Origin", origin)
            .header("X-CSRF-Token", &root.csrf)
            .body(Body::from(bytes.clone()))
            .unwrap(),
        )
    };
    assert_eq!(
        upload("operation.popup.create").await.unwrap().status(),
        StatusCode::INTERNAL_SERVER_ERROR
    );
    database::migrate(&pool).await.unwrap();
    for context in [
        "operation.popup.create",
        "operation.popup.update",
        "operation.qrcode.create",
    ] {
        let response = upload(context).await.unwrap();
        let status = response.status();
        let body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 65536).await.unwrap()).unwrap();
        assert_eq!(status, StatusCode::OK, "{context}: {body}");
        let asset = body["data"]["id"]
            .as_str()
            .unwrap()
            .parse::<Uuid>()
            .unwrap();
        let stored: (String, String) = sqlx::query_as(
            "SELECT artwork_permission, state FROM file_assets WHERE id=$1 AND school_id=$2",
        )
        .bind(asset)
        .bind(school_id)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(stored, (context.into(), "ready".into()));
    }
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn home_popup_publish_is_scoped_and_keeps_edits_private() {
    let admin = PgPool::connect(&std::env::var("LINJIAN_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    let pool = isolated(&admin, &format!("home_popups_{}", Uuid::new_v4().simple())).await;
    database::MIGRATOR.run_to(36, &pool).await.unwrap();
    let legacy = Uuid::new_v4();
    sqlx::query("INSERT INTO operation_resources(id,kind,title,active,sort_order,views,popup_strategy) VALUES($1,'qrcode','存量群码',false,5,6,'interval')")
        .bind(legacy).execute(&pool).await.unwrap();
    database::migrate(&pool).await.unwrap();
    let migrated: serde_json::Value =
        sqlx::query_scalar("SELECT to_jsonb(r) FROM operation_resources r WHERE id=$1")
            .bind(legacy)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(migrated["kind"], "home_popup");
    assert_eq!(migrated["popup_style"], "qrcode");
    assert_eq!(migrated["popup_strategy"], "interval");
    assert_eq!(migrated["sort_order"], 5);
    assert_eq!(migrated["views"], 6);
    assert_eq!(migrated["active"], false);
    assert_eq!(migrated["popup_needs_repair"], true);
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let account = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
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
    let mut schools = Vec::new();
    for name in ["弹窗学校一", "弹窗学校二"] {
        let school = app
            .schools
            .create(&root, name, 23.1, 113.3, ["广东省", "广州市", "天河区"])
            .await
            .unwrap();
        schools.push(serde_json::from_value::<Uuid>(school["id"].clone()).unwrap());
    }
    let run = |school, popup| {
        crate::operations_fixture::Service(
            linjian_api::operations::south::adapter::postgres::Repository(
                app.pool.clone(),
                app.options.files.clone(),
            ),
        )
        .execute(&root, Some(school), Command::HomePopups(popup))
    };
    let preview = || Popup::Preview(chrono::Utc::now());
    let draft = |revision, title| {
        serde_json::from_value(json!({
        "revision":revision,"configuration":{"title":title,"content":"正文","style":"text","strategy":"daily",
            "alt":"","action_label":"","action":{"kind":"none"},"priority":0,"sort_order":0,"interval_days":1}
    })).unwrap()
    };
    let publish = |id, revision, remind_again| {
        Popup::Publish(
            id,
            serde_json::from_value(json!({"revision":revision,"remind_again":remind_again}))
                .unwrap(),
        )
    };
    let school = schools[0];
    let row = run(school, Popup::Draft(None, draft(0, "初稿")))
        .await
        .unwrap();
    let id = serde_json::from_value(row["id"].clone()).unwrap();
    assert_eq!(run(school, preview()).await.unwrap()["items"], json!([]));
    let revision = row["revision"].as_i64().unwrap();
    let published = run(school, publish(id, revision, false)).await.unwrap();
    let revision = published["revision"].as_i64().unwrap();
    let row = run(school, Popup::Draft(Some(id), draft(revision, "新草稿")))
        .await
        .unwrap();
    assert_eq!(
        run(school, preview()).await.unwrap()["items"][0]["title"],
        "初稿"
    );
    assert_eq!(
        run(schools[1], preview()).await.unwrap()["items"],
        json!([])
    );
    assert!(matches!(
        run(school, publish(id, revision, true)).await,
        Err(Error::Conflict)
    ));
    run(school, publish(id, row["revision"].as_i64().unwrap(), true))
        .await
        .unwrap();
    let display = run(school, preview()).await.unwrap();
    assert_eq!(display["items"][0]["title"], "新草稿");
    assert_eq!(display["items"][0]["publication"], 2);
    assert_eq!(display["items"][0]["reminder"], 2);
    let student = linjian_api::miniapp_users::north::local::register(
        &linjian_api::miniapp_users::south::adapter::postgres::Repository(pool),
        "home-popup-app",
        "home-popup-student",
    )
    .await
    .unwrap();
    let (token, student) = IdentityRepository(app.pool.clone())
        .session(student, SessionKind::Miniapp, None)
        .await
        .unwrap();
    app.school_member_binding
        .bind(&student, school)
        .await
        .unwrap();
    let student = app
        .request_auth
        .authenticate(&token, SessionKind::Miniapp)
        .await
        .unwrap();
    let event_id = Uuid::new_v4();
    let event = json!({"event_id":event_id,"resource_id":id,"publication":2,"attempt_id":Uuid::new_v4(),"entry":"auto","event_type":"view"});
    for accepted in [true, false] {
        let request = Popup::Event(serde_json::from_value(event.clone()).unwrap());
        assert_eq!(
            crate::operations_fixture::Service(
                linjian_api::operations::south::adapter::postgres::Repository(
                    app.pool.clone(),
                    app.options.files.clone()
                )
            )
            .execute(&student, Some(school), Command::HomePopups(request))
            .await
            .unwrap()["accepted"],
            accepted
        );
    }
    let statistics = run(school, Popup::Statistics(id)).await.unwrap();
    assert_eq!(statistics["items"][0]["total"], 1);
}
