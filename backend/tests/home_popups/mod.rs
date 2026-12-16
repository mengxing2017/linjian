use crate::{PgPool, Uuid, bootstrap, database, isolated, json};
use linjian_api::{
    business::{Error, SessionKind},
    operations::{domain::home_popups::Command as Popup, south::port::Command},
};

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
        .identity
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, root) = app
        .identity
        .0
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
        app.operations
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
    let (token, student) = app
        .identity
        .0
        .session(student, SessionKind::Miniapp, None)
        .await
        .unwrap();
    app.schools.bind(&student, school).await.unwrap();
    let student = app
        .identity
        .authenticate(&token, SessionKind::Miniapp)
        .await
        .unwrap();
    let event_id = Uuid::new_v4();
    let event = json!({"event_id":event_id,"resource_id":id,"publication":2,"attempt_id":Uuid::new_v4(),"entry":"auto","event_type":"view"});
    for accepted in [true, false] {
        let request = Popup::Event(serde_json::from_value(event.clone()).unwrap());
        assert_eq!(
            app.operations
                .execute(&student, Some(school), Command::HomePopups(request))
                .await
                .unwrap()["accepted"],
            accepted
        );
    }
    let statistics = run(school, Popup::Statistics(id)).await.unwrap();
    assert_eq!(statistics["items"][0]["total"], 1);
}
