use crate::SchoolFixtures;
use crate::{
    Body, PgPool, Request, ServiceExt, StatusCode, Uuid, Value, bootstrap, database, isolated,
    json, migration, to_bytes,
};
use linjian_api::{
    business::{Actor, Error, SessionKind},
    operations::{
        domain::services::*,
        north::local::Service,
        south::{adapter::postgres::Repository, port::Command},
    },
};
pub(super) fn save(entity: &str, input: Value, id: Option<Uuid>) -> Command {
    Command::Services(ServiceCommand::Save {
        entity: entity.into(),
        id,
        input,
    })
}
pub(super) async fn actor(app: &bootstrap::Application, name: &str) -> Actor {
    let account = app
        .identity
        .bootstrap(name, name, "test-password-at-least-12", true)
        .await
        .unwrap();
    app.identity
        .0
        .session(
            account,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap()
        .1
}
#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn platform_manages_service_visibility_versions_and_metrics() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("service_operations_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = actor(&app, "root").await;
    let school: Uuid = app
        .schools
        .create(
            &root,
            "服务测试学校",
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
            &root,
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
    let outside: Uuid = app
        .schools
        .create(
            &root,
            "未授权目标学校",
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
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(256, 256)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let asset = media
        .upload(&root, None, png.into_inner(), Default::default())
        .await
        .unwrap();
    let ops = Service(Repository(pool.clone(), Default::default()));
    let post = Uuid::new_v4();
    let titled_post = Uuid::new_v4();
    let pending_post = Uuid::new_v4();
    let other_post = Uuid::new_v4();
    for (post_id, post_school, title, content) in [
        (post, school, "", "周五办理校园卡"),
        (titled_post, school, "办事指南", "周一去大厅"),
        (pending_post, school, "待审", "周五办理校园卡"),
        (other_post, other, "外校通知", "周五办理校园卡"),
    ] {
        sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content) VALUES('web',$1,$2,$3,$4,$5)")
            .bind(post_id).bind(post_school).bind(root.id).bind(title).bind(content).execute(&pool).await.unwrap();
        if post_id != pending_post {
            crate::approve_post(&pool, &root, post_id).await;
        }
    }
    let outbox_before_service_operations =
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap();
    for (search, selected, expected) in [
        (
            "校园卡",
            Some(other_post),
            json!([{"id":post,"title":"","display_label":"周五办理校园卡"}]),
        ),
        (
            "办事指南",
            Some(post),
            json!([{"id":post,"title":"","display_label":"周五办理校园卡"},{"id":titled_post,"title":"办事指南","display_label":"办事指南"}]),
        ),
        ("无匹配", Some(pending_post), json!([])),
    ] {
        let options = ops
            .execute(
                &root,
                Some(school),
                Command::Services(ServiceCommand::PostOptions {
                    search: search.into(),
                    selected,
                }),
            )
            .await
            .unwrap();
        assert_eq!(options["items"], expected);
    }
    let input = json!({"revision":0,"title":"图书服务","subtitle":"","badge":"","image_ref":{"kind":"builtin","name":"posts"},"note":"仅平台联系人","action":{"kind":"external","config":{"action":{"kind":"mini_program","short_link":"#小程序://图书服务/FixtureToken"}}},"active":true,"featured":true,"sort_order":1,"starts_at":null,"ends_at":null});
    let local = ops
        .execute(
            &root,
            Some(school),
            save("home-shortcuts", input.clone(), None),
        )
        .await
        .unwrap();
    let local_id = local["id"].as_str().unwrap().parse().unwrap();
    assert!(!local["active"].as_bool().unwrap());
    let mut enable_local = input.clone();
    enable_local["revision"] = local["revision"].clone();
    enable_local["featured"] = json!(false);
    ops.execute(
        &root,
        Some(school),
        save("home-shortcuts", enable_local, Some(local_id)),
    )
    .await
    .unwrap();
    let local_detail = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Detail(local_id)),
        )
        .await
        .unwrap();
    assert_eq!(
        local_detail["destination"]["action"],
        input["action"]["config"]["action"]
    );
    assert!(
        ops.execute(
            &root,
            Some(other),
            Command::Services(ServiceCommand::Detail(local_id))
        )
        .await
        .is_err()
    );
    let mut disable_local = input.clone();
    disable_local["revision"] = json!(2);
    disable_local["active"] = json!(false);
    ops.execute(
        &root,
        Some(school),
        save("home-shortcuts", disable_local, Some(local_id)),
    )
    .await
    .unwrap();
    let shortcut = ops
        .execute(&root, None, save("home-shortcuts", input.clone(), None))
        .await
        .unwrap();
    let id: Uuid = shortcut["id"].as_str().unwrap().parse().unwrap();
    let manager_id = app
        .identity
        .bootstrap("manager", "学校管理员", "test-password-at-least-12", false)
        .await
        .unwrap();
    app.schools
        .grant(&root, school, manager_id, "admin")
        .await
        .unwrap();
    let (manager_token, manager) = app
        .identity
        .0
        .session(
            manager_id,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    for command in [
        save("home-shortcuts", input.clone(), None),
        Command::Services(ServiceCommand::ManageDetail {
            entity: "home-shortcuts".into(),
            id: local_id,
        }),
        Command::Services(ServiceCommand::Delete {
            entity: "home-shortcuts".into(),
            id: local_id,
            revision: 3,
        }),
        Command::Services(ServiceCommand::ListVisibility(CatalogQuery::default())),
        Command::Services(ServiceCommand::SetVisibility {
            id,
            input: VisibilityInput {
                revision: 0,
                token: String::new(),
                active: false,
            },
        }),
        Command::Services(ServiceCommand::PostOptions {
            search: String::new(),
            selected: None,
        }),
    ] {
        assert!(matches!(
            ops.execute(&manager, Some(school), command).await,
            Err(Error::Forbidden)
        ));
    }
    assert!(
        ops.execute(
            &manager,
            Some(school),
            Command::Services(ServiceCommand::ListTags)
        )
        .await
        .is_ok()
    );
    let version: Uuid = shortcut["target_version_id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!(
        ops.execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Detail(id))
        )
        .await
        .is_err()
    );
    let mut note_edit = input.clone();
    note_edit["revision"] = shortcut["revision"].clone();
    note_edit["note"] = json!("更新后台备注");
    note_edit["active"] = json!(true);
    note_edit["featured"] = json!(true);
    let saved = ops
        .execute(&root, None, save("home-shortcuts", note_edit, Some(id)))
        .await
        .unwrap();
    assert_eq!(saved["target_version_id"], json!(version));
    assert!(saved.get("versions").is_none());
    use linjian_api::operations::domain::home_entries::{
        Action, Command as HomeCommand, Config, Entry,
    };
    let home_targets = |value: &Value| {
        value["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["id"].clone())
            .collect::<Vec<_>>()
    };
    let targets = ops
        .execute(
            &root,
            Some(school),
            Command::HomeEntries(HomeCommand::Targets),
        )
        .await
        .unwrap();
    assert!(home_targets(&targets).contains(&json!(version)));
    let home_id = Uuid::new_v4();
    let published = ops
        .execute(
            &root,
            Some(school),
            Command::HomeEntries(HomeCommand::Publish(Config {
                items: vec![Entry {
                    id: home_id,
                    title: "图书服务".into(),
                    icon_key: "service".into(),
                    icon_tone: None,
                    promoted: false,
                    active: true,
                    starts_at: None,
                    ends_at: None,
                    action: Action::MiniProgram {
                        version_id: Some(version),
                    },
                }],
                ..Default::default()
            })),
        )
        .await
        .unwrap();
    let home_revision = published["config"]["revision"].as_i64().unwrap();
    let resolve_home = || {
        Command::HomeEntries(HomeCommand::Resolve {
            id: home_id,
            revision: home_revision,
        })
    };
    let resolved = ops
        .execute(&root, Some(school), resolve_home())
        .await
        .unwrap();
    assert_eq!(
        resolved["action"]["short_link"],
        input["action"]["config"]["action"]["short_link"]
    );
    let other_catalog = ops
        .execute(
            &root,
            Some(outside),
            Command::Services(ServiceCommand::Catalog(CatalogQuery::default())),
        )
        .await
        .unwrap();
    assert_eq!(other_catalog["items"][0]["id"], json!(id));
    let detail = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Detail(id)),
        )
        .await
        .unwrap();
    assert_eq!(detail["action"]["version_id"], json!(version));
    assert_eq!(
        detail["destination"]["action"],
        input["action"]["config"]["action"]
    );
    let catalog = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Catalog(CatalogQuery::default())),
        )
        .await
        .unwrap();
    assert_eq!(catalog["featured"][0]["id"], shortcut["id"]);
    assert_eq!(catalog["items"][0]["icon"], "posts");
    assert!(!catalog.to_string().contains("更新后台备注"));
    assert!(catalog["items"][0]["destination"].is_null());
    assert!(
        ops.execute(
            &root,
            Some(other),
            save("home-shortcuts", input.clone(), Some(local_id))
        )
        .await
        .is_err()
    );
    let visibility = VisibilityInput {
        revision: 0,
        token: catalog["token"].as_str().unwrap().into(),
        active: false,
    };
    let hidden = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::SetVisibility {
                id,
                input: visibility,
            }),
        )
        .await
        .unwrap();
    let targets = ops
        .execute(
            &root,
            Some(school),
            Command::HomeEntries(HomeCommand::Targets),
        )
        .await
        .unwrap();
    assert!(!home_targets(&targets).contains(&json!(version)));
    assert!(matches!(
        ops.execute(&root, Some(school), resolve_home()).await,
        Err(Error::NotFound)
    ));
    assert!(
        ops.execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Detail(id))
        )
        .await
        .is_err()
    );
    assert!(
        ops.execute(
            &root,
            Some(other),
            Command::Services(ServiceCommand::Detail(id))
        )
        .await
        .is_ok()
    );
    ops.execute(
        &root,
        Some(school),
        Command::Services(ServiceCommand::SetVisibility {
            id,
            input: VisibilityInput {
                revision: 1,
                token: hidden["token"].as_str().unwrap().into(),
                active: true,
            },
        }),
    )
    .await
    .unwrap();
    let click = MetricInput {
        event_id: Uuid::new_v4(),
        resource_id: id,
        event_type: "click".into(),
        placement: "service_detail".into(),
        attempt_id: Some(Uuid::new_v4()),
        display_cycle: Uuid::new_v4(),
        occurred_at: chrono::Utc::now(),
        channel: Some("mini_program".into()),
        target_version_id: Some(version),
    };
    let result = OutcomeInput {
        event_id: Uuid::new_v4(),
        click_id: click.event_id,
        outcome: "api_success".into(),
        stage: "navigation_api".into(),
        attempt_id: click.attempt_id.unwrap(),
        occurred_at: chrono::Utc::now(),
    };
    assert!(matches!(
        ops.execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Outcome(result.clone()))
        )
        .await,
        Err(Error::Policy("click_not_received"))
    ));
    ops.execute(
        &root,
        Some(school),
        Command::Services(ServiceCommand::Metric(click.clone())),
    )
    .await
    .unwrap();
    ops.execute(
        &root,
        Some(school),
        Command::Services(ServiceCommand::Metric(click.clone())),
    )
    .await
    .unwrap();
    let mut mismatch = click.clone();
    mismatch.channel = Some("qr_code".into());
    assert!(matches!(
        ops.execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Metric(mismatch))
        )
        .await,
        Err(Error::Conflict)
    ));
    let mut disabled = input.clone();
    disabled["revision"] = saved["revision"].clone();
    disabled["active"] = json!(false);
    let disabled = ops
        .execute(&root, None, save("home-shortcuts", disabled, Some(id)))
        .await
        .unwrap();
    assert!(
        ops.execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Detail(id))
        )
        .await
        .is_err()
    );
    assert!(
        ops.download(
            &root,
            school,
            linjian_api::operations::south::port::MediaRequest::Service {
                asset: asset["image_ref"]["id"].as_str().unwrap().parse().unwrap(),
                version: None,
                id,
                channel: Some("qr_code".into())
            }
        )
        .await
        .is_err()
    );
    ops.execute(
        &root,
        Some(school),
        Command::Services(ServiceCommand::Outcome(result.clone())),
    )
    .await
    .unwrap();
    ops.execute(
        &root,
        Some(school),
        Command::Services(ServiceCommand::Outcome(result)),
    )
    .await
    .unwrap();
    let mut reused_attempt = click.clone();
    reused_attempt.event_id = Uuid::new_v4();
    assert!(
        ops.execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Metric(reused_attempt))
        )
        .await
        .is_err()
    );
    let counts:(i64,i64)=sqlx::query_as("SELECT clicks,api_success FROM operation_daily_metrics WHERE school_id=$1 AND resource_id=$2").bind(school).bind(id).fetch_one(&pool).await.unwrap();
    assert_eq!(counts, (1, 1));
    let mut changed = input;
    changed["revision"] = disabled["revision"].clone();
    changed["action"]["config"]["action"]["short_link"] = json!("mp://UpdatedFixtureToken");
    let changed = ops
        .execute(&root, None, save("home-shortcuts", changed, Some(id)))
        .await
        .unwrap();
    let new_version: Uuid = changed["target_version_id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    assert_ne!(new_version, version);
    assert!(matches!(
        ops.execute(&root, Some(school), resolve_home()).await,
        Err(Error::NotFound)
    ));
    let states: Vec<String> = sqlx::query_scalar(
        "SELECT state FROM operation_entry_versions WHERE entry_id=$1 ORDER BY version_number",
    )
    .bind(id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(states, ["superseded", "ready"]);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap(),
        outbox_before_service_operations
    );
    let (token, _) = app
        .identity
        .0
        .session(
            root.id,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let response = linjian_api::http::app_router(app.clone())
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/schools/{school}/operation-services"))
                .header("cookie", format!("linjian_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let document: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap()).unwrap();
    assert_eq!(document["data"]["type"], "operation-services");
    assert_eq!(document["data"]["id"], "current");
    assert!(document["data"]["attributes"].get("id").is_none());
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../api-contract/fixtures/operation-services.json"
    ))
    .unwrap();
    for key in fixture["data"]["attributes"].as_object().unwrap().keys() {
        assert!(
            document["data"]["attributes"].get(key).is_some(),
            "missing {key}"
        );
    }
    let router = linjian_api::http::app_router(app.clone());
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/schools/{school}/home-shortcuts"))
                .header("cookie", format!("linjian_session={manager_token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let detail_path = format!("/api/v1/schools/{school}/operation-services/{id}");
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(&detail_path)
                .header("cookie", format!("linjian_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let detail: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap()).unwrap();
    assert_eq!(detail["data"]["type"], "operation-services");
    let attributes = &detail["data"]["attributes"];
    assert_eq!(attributes["action"]["version_id"], json!(new_version));
    assert_eq!(
        attributes["destination"]["action"],
        json!({"kind":"mini_program","short_link":"mp://UpdatedFixtureToken"})
    );
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("{detail_path}/resolve?version={new_version}"))
                .header("cookie", format!("linjian_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    for (method, path) in [
        (
            "POST",
            format!("/api/v1/platform/home-shortcuts/{id}/review/approve"),
        ),
        (
            "POST",
            format!("/api/v1/schools/{school}/home-shortcuts/{id}/review/submit"),
        ),
        (
            "GET",
            format!("/api/v1/schools/{school}/home-shortcuts/preview"),
        ),
        ("POST", "/api/v1/platform/home-shortcuts/preview".into()),
        (
            "POST",
            format!("/api/v1/schools/{school}/home-shortcuts/preview"),
        ),
        (
            "POST",
            format!("/api/v1/schools/{school}/home-shortcuts/order"),
        ),
        (
            "POST",
            format!("/api/v1/schools/{school}/home-shortcuts/batch-status"),
        ),
        (
            "PATCH",
            format!("/api/v1/schools/{school}/home-shortcut-overrides/{id}"),
        ),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header("cookie", format!("linjian_session={token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert!(matches!(
            response.status(),
            StatusCode::NOT_FOUND | StatusCode::METHOD_NOT_ALLOWED
        ));
    }
    let response = router
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/schools/{school}/home-shortcut-visibility"))
                .header("cookie", format!("linjian_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap()).unwrap();
    assert_eq!(body["data"]["type"], "home-shortcut-visibility");
    let snapshot = migration::export(&pool, &Default::default()).await.unwrap();
    let target_schema = format!("service_restore_{}", Uuid::new_v4().simple());
    let target_pool = isolated(&admin, &target_schema).await;
    database::migrate(&target_pool).await.unwrap();
    migration::import(&target_pool, &snapshot, false, &Default::default())
        .await
        .unwrap();
    let restored:(i64,i64)=sqlx::query_as("SELECT clicks,api_success FROM operation_daily_metrics WHERE school_id=$1 AND resource_id=$2").bind(school).bind(id).fetch_one(&target_pool).await.unwrap();
    assert_eq!(restored, (1, 1));
    target_pool.close().await;
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "DROP SCHEMA {target_schema} CASCADE"
    )))
    .execute(&admin)
    .await
    .unwrap();
    admin.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn shortcut_visibility_and_reports_are_scoped() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("service_visibility_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = actor(&app, "visibility-root").await;
    let school: Uuid = app
        .schools
        .create(
            &root,
            "本校显隐学校",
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
            &root,
            "其他报表学校",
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
    image::DynamicImage::new_rgb8(2, 2)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let platform_asset = media
        .upload(&root, None, png.get_ref().clone(), Default::default())
        .await
        .unwrap();
    let ops = Service(Repository(pool.clone(), Default::default()));
    let input = |name: &str, title: &str| json!({"revision":0,"title":title,"subtitle":"","badge":"","image_ref":{"kind":"builtin","name":name},"note":null,"action":{"kind":"internal_page","page":"feed"},"active":true,"featured":true,"sort_order":1,"starts_at":null,"ends_at":null});
    let global = ops
        .execute(
            &root,
            None,
            save("home-shortcuts", input("service", "平台服务"), None),
        )
        .await
        .unwrap();
    let first = ops
        .execute(
            &root,
            Some(school),
            save("home-shortcuts", input("school", "本校一"), None),
        )
        .await
        .unwrap();
    ops.execute(
        &root,
        Some(school),
        save("home-shortcuts", input("school", "本校二"), None),
    )
    .await
    .unwrap();
    sqlx::query("UPDATE operation_resources SET active=true WHERE kind='shortcut'")
        .execute(&pool)
        .await
        .unwrap();
    let global_id = global["id"].as_str().unwrap().parse::<Uuid>().unwrap();
    let first_id = first["id"].as_str().unwrap().parse::<Uuid>().unwrap();
    let visibility = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::ListVisibility(CatalogQuery {
                size: Some(1),
                ..Default::default()
            })),
        )
        .await
        .unwrap();
    assert_eq!(
        visibility["items"],
        json!([{"id": global_id, "title": "平台服务", "visible": true, "hidden_reason": null, "can_change": true, "revision": 0}])
    );
    assert_eq!(visibility["has_more"], false);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM operation_metric_events")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    let change = |id, token: &str, revision, active| {
        Command::Services(ServiceCommand::SetVisibility {
            id,
            input: VisibilityInput {
                revision,
                token: token.into(),
                active,
            },
        })
    };
    let token = visibility["token"].as_str().unwrap();
    assert!(matches!(
        ops.execute(&root, Some(school), change(global_id, token, 9, false))
            .await,
        Err(Error::Conflict)
    ));
    assert!(matches!(
        ops.execute(&root, Some(school), change(first_id, token, 0, false))
            .await,
        Err(Error::NotFound)
    ));
    let hidden = ops
        .execute(&root, Some(school), change(global_id, token, 0, false))
        .await
        .unwrap();
    assert_ne!(hidden["token"], token);
    assert!(matches!(
        ops.execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Detail(global_id))
        )
        .await,
        Err(Error::NotFound)
    ));
    ops.execute(
        &root,
        Some(school),
        change(global_id, hidden["token"].as_str().unwrap(), 1, true),
    )
    .await
    .unwrap();
    assert!(
        ops.execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Detail(global_id))
        )
        .await
        .is_ok()
    );
    assert!(
        ops.download(
            &root,
            school,
            linjian_api::operations::south::port::MediaRequest::Service {
                asset: platform_asset["image_ref"]["id"]
                    .as_str()
                    .unwrap()
                    .parse()
                    .unwrap(),
                version: None,
                id: global_id,
                channel: None
            }
        )
        .await
        .is_err()
    );
    let event = MetricInput {
        event_id: Uuid::new_v4(),
        resource_id: global_id,
        event_type: "view".into(),
        placement: "home_shortcut".into(),
        attempt_id: None,
        display_cycle: Uuid::new_v4(),
        occurred_at: chrono::Utc::now(),
        channel: None,
        target_version_id: None,
    };
    ops.execute(
        &root,
        Some(school),
        Command::Services(ServiceCommand::Metric(event.clone())),
    )
    .await
    .unwrap();
    let mut duplicate_cycle = event.clone();
    duplicate_cycle.event_id = Uuid::new_v4();
    ops.execute(
        &root,
        Some(school),
        Command::Services(ServiceCommand::Metric(duplicate_cycle)),
    )
    .await
    .unwrap();
    let day = chrono::Utc::now().date_naive();
    let start = day.and_hms_opt(0, 0, 0).unwrap().and_utc() - chrono::Duration::hours(8);
    let report = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Report(ReportInput {
                starts_at: start,
                ends_at: start + chrono::Duration::days(2),
                ..Default::default()
            })),
        )
        .await
        .unwrap();
    assert_eq!(report["report"]["rows"][0]["views"], 1);
    assert_eq!(report["report"]["coverage"]["partial"], true);
    let filtered = ops
        .execute(
            &root,
            None,
            Command::Services(ServiceCommand::Report(ReportInput {
                starts_at: start,
                ends_at: start + chrono::Duration::days(2),
                school_ids: vec![school],
                placement: Some("service_detail".into()),
                ..Default::default()
            })),
        )
        .await
        .unwrap();
    assert_eq!(filtered["report"]["rows"], json!([]));
    assert!(
        ops.execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Report(ReportInput {
                starts_at: start,
                ends_at: start + chrono::Duration::days(2),
                school_ids: vec![other],
                ..Default::default()
            }))
        )
        .await
        .is_err()
    );
    let report_id = report["id"].as_str().unwrap().parse::<Uuid>().unwrap();
    let beyond = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::ReadReport {
                id: report_id,
                export: false,
                page: linjian_api::business::Page {
                    page: Some(2),
                    page_size: Some(100),
                    ..Default::default()
                },
            }),
        )
        .await
        .unwrap();
    assert_eq!(beyond["report"]["rows"], json!([]));
    assert_eq!(beyond["report"]["pagination"]["total"], 1);
    for _ in 0..3 {
        ops.execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Report(ReportInput {
                starts_at: start,
                ends_at: start + chrono::Duration::days(2),
                ..Default::default()
            })),
        )
        .await
        .unwrap();
    }
    let limited = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Report(ReportInput {
                starts_at: start,
                ends_at: start + chrono::Duration::days(2),
                ..Default::default()
            })),
        )
        .await;
    assert!(matches!(
        limited,
        Err(linjian_api::business::Error::RateLimited)
    ));
    sqlx::query(
        "UPDATE operation_report_snapshots SET expires_at=now()-interval '1 second' WHERE id=$1",
    )
    .bind(filtered["id"].as_str().unwrap().parse::<Uuid>().unwrap())
    .execute(&pool)
    .await
    .unwrap();
    ops.execute(
        &root,
        Some(school),
        Command::Services(ServiceCommand::Report(ReportInput {
            starts_at: start,
            ends_at: start + chrono::Duration::days(2),
            ..Default::default()
        })),
    )
    .await
    .unwrap();
    assert!(
        ops.execute(
            &root,
            Some(other),
            Command::Services(ServiceCommand::ReadReport {
                id: report_id,
                export: true,
                page: Default::default()
            })
        )
        .await
        .is_err()
    );
    sqlx::query(
        "UPDATE operation_report_snapshots SET expires_at=now()-interval '1 minute' WHERE id=$1",
    )
    .bind(report_id)
    .execute(&pool)
    .await
    .unwrap();
    assert!(
        ops.execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::ReadReport {
                id: report_id,
                export: true,
                page: Default::default()
            })
        )
        .await
        .is_err()
    );
    sqlx::query(
        "UPDATE operation_metric_events SET created_at=now()-interval '9 days' WHERE school_id=$1",
    )
    .bind(school)
    .execute(&pool)
    .await
    .unwrap();
    ops.0.cleanup_metrics().await.unwrap();
    let retained: i64 = sqlx::query_scalar(
        "SELECT sum(views)::bigint FROM operation_daily_metrics WHERE school_id=$1",
    )
    .bind(school)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(retained, 1);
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
