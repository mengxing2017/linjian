use crate::operations_fixture::{Command, MediaRequest};
use crate::{
    PgPool, Uuid, Value, bootstrap, database, isolated, json,
    member_permissions_fixture::SchoolFixtures,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Error, SessionKind},
    operations::domain::home_entries::{Command as Home, Config, Preview},
};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn home_entry_management_applies_individual_changes_over_http() {
    use crate::{Body, Request, ServiceExt, StatusCode, to_bytes};
    let admin = PgPool::connect(&std::env::var("LINJIAN_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("home_entry_management_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root_id = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let origin = "http://localhost:5173";
    let (token, root) = IdentityRepository(app.pool.clone())
        .session(root_id, SessionKind::AdminBrowser, Some(origin))
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &root,
            "快捷入口管理学校",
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
            "快捷入口其他学校",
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
    let router = linjian_api::http::app_router(app.clone());
    let send = async |school: Uuid, method: &str, path: &str, attributes: Value, csrf: bool| {
        let mut request = Request::builder()
            .method(method)
            .uri(format!("/api/v1/schools/{school}/home-entry-config{path}"))
            .header("Cookie", format!("linjian_session={token}"))
            .header("Origin", origin)
            .header("Content-Type", "application/vnd.api+json");
        if csrf {
            request = request.header("X-CSRF-Token", &root.csrf);
        }
        let body = json!({"data":{"type":"home-entry-change","attributes":attributes}});
        let response = router
            .clone()
            .oneshot(request.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let document: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 100_000).await.unwrap())
                .unwrap();
        (status, document["data"]["attributes"].clone())
    };
    let image = Uuid::new_v4();
    let short_link = Uuid::new_v4();
    let image_entry = json!({"id":image,"title":"活动图片","icon_key":"star","active":true,"promoted":false,"starts_at":null,"ends_at":null,"action":{"kind":"image","asset_id":null,"description":""}});
    let mut link_entry = json!({"id":short_link,"title":"校园服务","icon_key":"gift","active":true,"promoted":false,"starts_at":null,"ends_at":null,"action":{"kind":"mini_program","short_link":"mp://FixtureToken"}});
    let create = json!({"revision":0,"item":image_entry});
    assert_eq!(
        send(school, "POST", "/items", create.clone(), false)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    let (left, right) = tokio::join!(
        send(school, "POST", "/items", create.clone(), true),
        send(school, "POST", "/items", create, true)
    );
    let (winner, loser) = if left.0 == StatusCode::OK {
        (left, right)
    } else {
        (right, left)
    };
    assert_eq!(winner.0, StatusCode::OK);
    assert_eq!(loser.0, StatusCode::CONFLICT);
    assert_eq!(winner.1["config"]["items"][0]["active"], false);
    let image_status = format!("/items/{image}/status");
    assert_eq!(
        send(
            school,
            "POST",
            &image_status,
            json!({"revision":1,"active":true}),
            true
        )
        .await
        .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        send(
            other,
            "POST",
            &image_status,
            json!({"revision":0,"active":true}),
            true
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let (status, created) = send(
        school,
        "POST",
        "/items",
        json!({"revision":1,"item":link_entry}),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(created["config"]["revision"], 2);
    let link_status = format!("/items/{short_link}/status");
    let (status, enabled) = send(
        school,
        "POST",
        &link_status,
        json!({"revision":2,"active":true}),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        enabled["display_statuses"][short_link.to_string()],
        "displaying"
    );
    let display = crate::operations_fixture::Service(
        linjian_api::operations::south::adapter::postgres::Repository(
            app.pool.clone(),
            app.options.files.clone(),
        ),
    )
    .execute(&root, Some(school), Command::Display)
    .await
    .unwrap();
    assert_eq!(
        display["home_entries"]["items"][0]["id"],
        short_link.to_string()
    );
    let link_path = format!("/items/{short_link}");
    link_entry["active"] = json!(false);
    link_entry["title"] = json!("新服务");
    let (status, edited) = send(
        school,
        "PATCH",
        &link_path,
        json!({"revision":3,"item":link_entry}),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(edited["config"]["items"][1]["active"], true);
    assert_eq!(
        send(school, "DELETE", &link_path, json!({"revision":4}), true)
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    sqlx::query("UPDATE operation_home_entry_items SET item=jsonb_set(item,'{active}','true') WHERE school_id=$1 AND id=$2")
        .bind(school).bind(image).execute(&pool).await.unwrap();
    let (status, saved) = send(
        school,
        "PUT",
        "/order",
        json!({"revision":4,"item_ids":[short_link,image]}),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["config"]["items"][0]["id"], short_link.to_string());
    assert_eq!(saved["display_statuses"][image.to_string()], "unavailable");
    assert_eq!(
        send(
            school,
            "PATCH",
            "/carousel",
            json!({"revision":5,"autoplay":false,"interval_seconds":8}),
            true
        )
        .await
        .0,
        StatusCode::OK
    );
    let (status, stopped) = send(
        school,
        "POST",
        &link_status,
        json!({"revision":6,"active":false}),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        stopped["display_statuses"][short_link.to_string()],
        "not_displayed"
    );
    assert!(matches!(
        crate::operations_fixture::Service(
            linjian_api::operations::south::adapter::postgres::Repository(
                app.pool.clone(),
                app.options.files.clone()
            )
        )
        .execute(
            &root,
            Some(school),
            Command::HomeEntries(Home::Resolve {
                id: short_link,
                revision: 6
            })
        )
        .await,
        Err(Error::NotFound)
    ));
    let (status, deleted) = send(school, "DELETE", &link_path, json!({"revision":7}), true).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(deleted["config"]["items"].as_array().unwrap().len(), 1);
    sqlx::query("UPDATE accounts SET platform_admin=false WHERE id=$1")
        .bind(root_id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        send(
            school,
            "POST",
            &image_status,
            json!({"revision":8,"active":false}),
            true
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_events WHERE school_id=$1 AND action LIKE 'operation.home_entry.%'").bind(school).fetch_one(&pool).await.unwrap();
    assert_eq!(count, 8);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn home_entries_are_school_scoped_revisioned_and_audited() {
    let admin = PgPool::connect(&std::env::var("LINJIAN_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("home_entries_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::MIGRATOR.run_to(33, &pool).await.unwrap();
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
    for name in ["快捷入口学校一", "快捷入口学校二"] {
        let school = app
            .schools
            .create(&root, name, 23.1, 113.3, ["广东省", "广州市", "天河区"])
            .await
            .unwrap();
        schools.push(school["id"].as_str().unwrap().parse::<Uuid>().unwrap());
    }
    let execute = |school, command| {
        crate::operations_fixture::Service(
            linjian_api::operations::south::adapter::postgres::Repository(
                app.pool.clone(),
                app.options.files.clone(),
            ),
        )
        .execute(&root, Some(school), Command::HomeEntries(command))
    };
    let school = schools[0];
    let mut school_managers = Vec::new();
    for role in ["admin", "operator"] {
        let account = app
            .managed_accounts
            .bootstrap(
                &format!("home-{role}"),
                "学校账号",
                "test-password-at-least-12",
                false,
            )
            .await
            .unwrap();
        app.grant(&root, school, account, role).await.unwrap();
        let (_, manager) = IdentityRepository(app.pool.clone())
            .session(
                account,
                SessionKind::AdminBrowser,
                Some("http://localhost:5173"),
            )
            .await
            .unwrap();
        sqlx::query("INSERT INTO school_member_authorizations (school_id,account_id,revision,updated_by) VALUES ($1,$2,7,$3) ON CONFLICT (school_id,account_id) DO UPDATE SET revision=7")
            .bind(school).bind(account).bind(root.id).execute(&pool).await.unwrap();
        for (key, effect) in [
            ("operation.home_entry.read", "allow"),
            (
                "operation.home_entry.publish",
                if role == "admin" { "allow" } else { "deny" },
            ),
            ("operation.banner.create", "deny"),
        ] {
            sqlx::query("INSERT INTO school_member_permission_overrides (school_id,account_id,permission_key,effect,updated_by) VALUES ($1,$2,$3,$4,$5)")
                .bind(school).bind(account).bind(key).bind(effect).bind(root.id).execute(&pool).await.unwrap();
        }
        school_managers.push(manager);
    }
    assert_eq!(
        execute(school, Home::Read).await.unwrap()["config"]["revision"],
        0
    );
    let entry_id = Uuid::new_v4();
    let mut input: Config = serde_json::from_value(json!({"revision":0,"carousel":{"autoplay":false,"interval_seconds":7},"items":[{"id":entry_id,"title":"校内活动","icon_key":"star","promoted":true,"active":true,"starts_at":null,"ends_at":null,"action":{"kind":"mini_program","short_link":" #小程序://校内活动/FixtureToken "}}]})).unwrap();
    input.items[0].icon_tone = Some(Some(
        linjian_api::operations::domain::operation_icons::Tone::Rose,
    ));
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(300, 300)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let artwork = linjian_api::schools::north::artwork::Service(
        linjian_api::schools::south::adapter::postgres::Repository(pool.clone()),
    );
    let png = png.into_inner();
    let asset = artwork
        .upload_scoped(
            &root,
            Some(school),
            png.clone(),
            Default::default(),
            "operation.home_entry.publish",
        )
        .await
        .unwrap();
    let image_id = Uuid::new_v4();
    input.items.push(serde_json::from_value(json!({"id":image_id,"title":"活动图片","icon_key":"gift","promoted":false,"active":true,"starts_at":null,"ends_at":null,"action":{"kind":"image","asset_id":asset["image_ref"]["id"],"description":"海报"}})).unwrap());
    assert!(matches!(
        execute(schools[1], Home::Publish(input.clone())).await,
        Err(Error::Invalid(_))
    ));
    let (first, second) = tokio::join!(
        execute(school, Home::Publish(input.clone())),
        execute(school, Home::Publish(input.clone()))
    );
    assert!(matches!(
        (first, second),
        (Ok(_), Err(Error::Conflict)) | (Err(Error::Conflict), Ok(_))
    ));
    let resolve = |school, revision| {
        execute(
            school,
            Home::Resolve {
                id: entry_id,
                revision,
            },
        )
    };
    assert_eq!(
        resolve(school, 1).await.unwrap()["action"],
        json!({"kind":"mini_program","target_title":"校内活动","short_link":"#小程序://校内活动/FixtureToken"})
    );
    assert!(matches!(resolve(schools[1], 1).await, Err(Error::NotFound)));
    let download = |school, revision| {
        crate::operations_fixture::Service(
            linjian_api::operations::south::adapter::postgres::Repository(
                app.pool.clone(),
                app.options.files.clone(),
            ),
        )
        .download(
            &root,
            school,
            MediaRequest::HomeEntry {
                id: image_id,
                revision,
            },
        )
    };
    assert!(download(school, 1).await.is_ok());
    assert!(matches!(
        download(schools[1], 1).await,
        Err(Error::NotFound)
    ));

    let post_options = || Command::PostOptions {
        page: Default::default(),
        context: "operation.home_entry.read".into(),
    };
    let preview = || {
        Home::Preview(Preview {
            at: chrono::Utc::now(),
            config: input.clone(),
        })
    };
    let asset_id = asset["id"].as_str().unwrap().parse().unwrap();
    assert!(execute(school, Home::Icons).await.is_ok());
    assert!(execute(school, preview()).await.is_ok());
    assert!(
        crate::operations_fixture::Service(
            linjian_api::operations::south::adapter::postgres::Repository(
                app.pool.clone(),
                app.options.files.clone()
            )
        )
        .execute(&root, Some(school), post_options())
        .await
        .is_ok()
    );
    assert_eq!(
        artwork
            .list_scoped(
                &root,
                Some(school),
                Default::default(),
                "operation.home_entry.publish"
            )
            .await
            .unwrap()
            .len(),
        1
    );
    assert!(
        artwork
            .media_scoped(
                &root,
                Some(school),
                asset_id,
                false,
                Default::default(),
                "operation.home_entry.read"
            )
            .await
            .is_ok()
    );
    sqlx::query("UPDATE accounts SET platform_admin=false WHERE id=$1")
        .bind(root.id)
        .execute(&pool)
        .await
        .unwrap();
    for manager in school_managers.iter().chain(std::iter::once(&root)) {
        for command in [
            Command::HomeEntries(Home::Read),
            Command::HomeEntries(Home::Icons),
            Command::HomeEntries(preview()),
            Command::HomeEntries(Home::Publish(Config {
                revision: 1,
                ..input.clone()
            })),
            post_options(),
        ] {
            assert!(matches!(
                crate::operations_fixture::Service(
                    linjian_api::operations::south::adapter::postgres::Repository(
                        app.pool.clone(),
                        app.options.files.clone()
                    )
                )
                .execute(manager, Some(school), command)
                .await,
                Err(Error::Forbidden)
            ));
        }
        assert!(matches!(
            artwork
                .upload_scoped(
                    manager,
                    Some(school),
                    png.clone(),
                    Default::default(),
                    "operation.home_entry.publish"
                )
                .await,
            Err(Error::Forbidden)
        ));
        for context in ["operation.home_entry.read", "operation.home_entry.publish"] {
            assert!(matches!(
                artwork
                    .list_scoped(manager, Some(school), Default::default(), context)
                    .await,
                Err(Error::Forbidden)
            ));
            assert!(matches!(
                artwork
                    .media_scoped(
                        manager,
                        Some(school),
                        asset_id,
                        false,
                        Default::default(),
                        context
                    )
                    .await,
                Err(Error::Forbidden)
            ));
        }
    }
    sqlx::query("UPDATE accounts SET platform_admin=true WHERE id=$1")
        .bind(root.id)
        .execute(&pool)
        .await
        .unwrap();

    let student = linjian_api::miniapp_users::north::local::register(
        &linjian_api::miniapp_users::south::adapter::postgres::Repository(pool.clone()),
        "home-app",
        "home-student",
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
    assert!(matches!(
        crate::operations_fixture::Service(
            linjian_api::operations::south::adapter::postgres::Repository(
                app.pool.clone(),
                app.options.files.clone()
            )
        )
        .execute(&student, Some(school), Command::HomeEntries(Home::Read))
        .await,
        Err(Error::Forbidden)
    ));
    assert!(
        crate::operations_fixture::Service(
            linjian_api::operations::south::adapter::postgres::Repository(
                app.pool.clone(),
                app.options.files.clone()
            )
        )
        .download(
            &student,
            school,
            MediaRequest::HomeEntry {
                id: image_id,
                revision: 1
            }
        )
        .await
        .is_ok()
    );
    assert!(
        crate::operations_fixture::Service(
            linjian_api::operations::south::adapter::postgres::Repository(
                app.pool.clone(),
                app.options.files.clone()
            )
        )
        .execute(
            &student,
            Some(school),
            Command::HomeEntries(Home::Resolve {
                id: entry_id,
                revision: 1
            })
        )
        .await
        .is_ok()
    );

    database::migrate(&pool).await.unwrap();
    let display = |actor, scope| {
        crate::operations_fixture::Service(
            linjian_api::operations::south::adapter::postgres::Repository(
                app.pool.clone(),
                app.options.files.clone(),
            ),
        )
        .execute(actor, Some(scope), Command::Display)
    };
    let root_display = display(&root, school).await.unwrap();
    assert!(
        root_display["home_entries"]["items"][1]["action"]["image_url"]
            .as_str()
            .unwrap()
            .ends_with(&format!("/{image_id}/image?revision=1"))
    );
    let entry = &root_display["home_entries"]["items"][0];
    assert_eq!(entry["id"], entry_id.to_string());
    assert_eq!(
        entry["icon_visual"],
        json!({"version":2,"asset_key":"star","tone":"rose"})
    );
    assert_eq!(
        entry["action"],
        json!({"kind":"mini_program","target_title":"校内活动"})
    );
    assert_eq!(
        display(&root, schools[1]).await.unwrap()["home_entries"]["items"],
        json!([])
    );
    assert_eq!(
        display(&student, school).await.unwrap()["home_entries"],
        root_display["home_entries"]
    );
    let catalog: Value = sqlx::query_scalar("SELECT forum_permission_catalog()")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        catalog,
        json!(linjian_api::schools::domain::permissions::catalog())
    );
    for manager in &school_managers {
        let revision: i64 = sqlx::query_scalar("SELECT revision FROM school_member_authorizations WHERE school_id=$1 AND account_id=$2").bind(school).bind(manager.id).fetch_one(&pool).await.unwrap();
        assert_eq!(revision, 8);
        let keys: Vec<String> = sqlx::query_scalar("SELECT permission_key FROM school_member_permission_overrides WHERE school_id=$1 AND account_id=$2").bind(school).bind(manager.id).fetch_all(&pool).await.unwrap();
        assert_eq!(keys, ["operation.banner.create"]);
        assert!(matches!(
            crate::operations_fixture::Service(
                linjian_api::operations::south::adapter::postgres::Repository(
                    app.pool.clone(),
                    app.options.files.clone()
                )
            )
            .execute(manager, Some(school), Command::HomeEntries(Home::Read))
            .await,
            Err(Error::Forbidden)
        ));
    }
    assert_eq!(
        execute(school, Home::Read).await.unwrap()["config"]["revision"],
        1
    );
    assert!(download(school, 1).await.is_ok());
    input.revision = 1;
    input.items[0].icon_tone = None;
    let legacy = execute(school, Home::Publish(input.clone())).await.unwrap();
    assert_eq!(legacy["config"]["items"][0]["icon_tone"], "rose");
    assert!(matches!(resolve(school, 1).await, Err(Error::NotFound)));
    assert!(matches!(download(school, 1).await, Err(Error::NotFound)));
    assert!(download(school, 2).await.is_ok());
    input.revision = 2;
    input.items[0].icon_tone = Some(None);
    let cleared = execute(school, Home::Publish(input.clone())).await.unwrap();
    assert!(cleared["config"]["items"][0]["icon_tone"].is_null());
    input.revision = 3;
    input.items.remove(0);
    assert_eq!(
        execute(school, Home::Publish(input)).await.unwrap()["config"]["revision"],
        4
    );
    let details: Vec<Value> = sqlx::query_scalar("SELECT detail FROM audit_events WHERE school_id=$1 AND action='operation.home_entry.publish'")
        .bind(school).fetch_all(&pool).await.unwrap();
    assert_eq!(details.len(), 4);
    assert!(matches!(resolve(school, 4).await, Err(Error::NotFound)));

    let legacy_feed = Uuid::new_v4();
    let legacy_entries = [
        (
            Uuid::new_v4(),
            true,
            json!({"kind":"mini_program","version_id":Uuid::new_v4()}),
        ),
        (
            Uuid::new_v4(),
            false,
            json!({"kind":"mini_program","version_id":null}),
        ),
        (
            legacy_feed,
            true,
            json!({"kind":"internal_page","page":"feed","object_id":null}),
        ),
    ];
    for (order, (id, active, action)) in (1..).zip(legacy_entries) {
        sqlx::query("INSERT INTO operation_home_entry_items (school_id,id,sort_order,item) VALUES ($1,$2,$3,$4)")
            .bind(school).bind(id).bind(order).bind(json!({"id":id,"title":"旧入口","icon_key":"star","active":active,"promoted":false,"action":action}))
            .execute(&pool).await.unwrap();
    }
    sqlx::query("INSERT INTO operation_home_entry_configs (school_id,revision,autoplay,interval_seconds,edited_by) VALUES ($1,7,false,7,$2)")
        .bind(schools[1]).bind(root.id).execute(&pool).await.unwrap();
    sqlx::raw_sql(include_str!(
        "../../migrations/0032_home_entry_short_links.sql"
    ))
    .execute(&pool)
    .await
    .unwrap();
    let migrated = execute(school, Home::Read).await.unwrap();
    assert_eq!(migrated["config"]["revision"], 5);
    assert_eq!(migrated["config"]["items"].as_array().unwrap().len(), 2);
    assert_eq!(
        migrated["config"]["items"][1]["id"],
        legacy_feed.to_string()
    );
    assert_eq!(
        execute(schools[1], Home::Read).await.unwrap()["config"]["revision"],
        7
    );
    let display = crate::operations_fixture::Service(
        linjian_api::operations::south::adapter::postgres::Repository(
            app.pool.clone(),
            app.options.files.clone(),
        ),
    )
    .execute(&root, Some(school), Command::Display)
    .await
    .unwrap();
    let items = display["home_entries"]["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["id"], image_id.to_string());
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
