use crate::operations_fixture::{Command, Service};
use crate::{PgPool, Uuid, Value, bootstrap, database, isolated, json};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Error, SessionKind},
    operations::{domain::ResourceInput, south::adapter::postgres::Repository},
    schools::domain::permissions::{CATALOG_VERSION, Effect, Override, Save},
};

fn authorization(role: &str, revision: &str, allow: bool) -> Save {
    Save {
        catalog_version: CATALOG_VERSION.into(),
        expected_revision: revision.into(),
        role: role.into(),
        overrides: if allow {
            ["read", "create", "update", "delete"]
                .into_iter()
                .map(|action| Override {
                    permission_key: format!("operation.banner.{action}"),
                    effect: Effect::Allow,
                })
                .collect()
        } else {
            vec![]
        },
        reason: "平台配置学校广告职责".into(),
    }
}

fn input(asset: &Value, title: &str) -> ResourceInput {
    serde_json::from_value(json!({"revision":0,"title":title,"content":"","image_ref":asset,"action":{"kind":"none"},"active":true,"sort_order":0,"starts_at":null,"ends_at":null,"popup_strategy":"daily","popup_interval_days":1})).unwrap()
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn school_banner_capacity_permissions_concurrency_and_display() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("banner_carousel_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root_id = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, root) = IdentityRepository(app.pool.clone())
        .session(
            root_id,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let mut schools = Vec::new();
    for name in ["广告学校一", "广告学校二"] {
        schools.push(
            app.schools
                .create(&root, name, 23.1, 113.3, ["广东省", "广州市", "天河区"])
                .await
                .unwrap()["id"]
                .as_str()
                .unwrap()
                .parse::<Uuid>()
                .unwrap(),
        );
    }
    let operator_id = app
        .managed_accounts
        .bootstrap("operator", "本校操作员", "test-password-at-least-12", false)
        .await
        .unwrap();
    app.school_permissions
        .save_authorization(
            &root,
            schools[0],
            operator_id,
            authorization("operator", "0", true),
        )
        .await
        .unwrap();
    let (_, operator) = IdentityRepository(app.pool.clone())
        .session(
            operator_id,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(1500, 500)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let artwork = linjian_api::schools::north::artwork::Service(
        linjian_api::schools::south::adapter::postgres::Repository(pool.clone()),
    );
    let mut assets = Vec::new();
    for scope in [Some(schools[0]), Some(schools[1]), None] {
        assets.push(
            artwork
                .upload(&root, scope, png.get_ref().clone(), Default::default())
                .await
                .unwrap()["image_ref"]
                .clone(),
        );
    }
    // Operators may upload their own banner artwork but cannot write another school.
    artwork
        .upload_scoped(
            &operator,
            Some(schools[0]),
            png.get_ref().clone(),
            Default::default(),
            "operation.banner.create",
        )
        .await
        .unwrap();
    assert!(matches!(
        artwork
            .upload_scoped(
                &operator,
                Some(schools[1]),
                png.get_ref().clone(),
                Default::default(),
                "operation.banner.create"
            )
            .await,
        Err(Error::Forbidden)
    ));
    let operations = Service(Repository(pool.clone(), Default::default()));
    let mut first = Value::Null;
    for i in 0..9 {
        operations
            .execute(
                &root,
                None,
                Command::Save {
                    kind: "banner".into(),
                    id: None,
                    input: input(&assets[2], &format!("平台{i}")),
                },
            )
            .await
            .unwrap();
        if i < 8 {
            let mut value = input(&assets[0], &format!("学校一{i}"));
            if i == 0 {
                value.active = false;
            }
            let row = operations
                .execute(
                    &operator,
                    Some(schools[0]),
                    Command::Save {
                        kind: "banner".into(),
                        id: None,
                        input: value,
                    },
                )
                .await
                .unwrap();
            if i == 0 {
                first = row;
            }
        }
    }
    let left = operations.execute(
        &operator,
        Some(schools[0]),
        Command::Save {
            kind: "banner".into(),
            id: None,
            input: input(&assets[0], "并发九一"),
        },
    );
    let right = operations.execute(
        &operator,
        Some(schools[0]),
        Command::Save {
            kind: "banner".into(),
            id: None,
            input: input(&assets[0], "并发九二"),
        },
    );
    let (left, right) = tokio::join!(left, right);
    assert_eq!(usize::from(left.is_ok()) + usize::from(right.is_ok()), 1);
    assert!(matches!(
        (&left, &right),
        (Err(Error::BannerLimitExceeded), Ok(_)) | (Ok(_), Err(Error::BannerLimitExceeded))
    ));
    assert!(matches!(
        operations
            .execute(
                &root,
                None,
                Command::Save {
                    kind: "banner".into(),
                    id: None,
                    input: input(&assets[2], "平台十")
                }
            )
            .await,
        Err(Error::BannerLimitExceeded)
    ));
    // A different school has a separate nine-record allowance.
    for i in 0..9 {
        operations
            .execute(
                &root,
                Some(schools[1]),
                Command::Save {
                    kind: "banner".into(),
                    id: None,
                    input: input(&assets[1], &format!("学校二{i}")),
                },
            )
            .await
            .unwrap();
    }
    assert!(matches!(
        operations
            .execute(
                &operator,
                Some(schools[1]),
                Command::Save {
                    kind: "banner".into(),
                    id: None,
                    input: input(&assets[1], "跨校")
                }
            )
            .await,
        Err(Error::Forbidden)
    ));
    let display = operations
        .execute(&operator, Some(schools[0]), Command::Display)
        .await
        .unwrap();
    let banners = display["banners"].as_array().unwrap();
    assert_eq!(banners.len(), 9);
    assert!(
        banners[..8]
            .iter()
            .all(|item| item["school_id"] == schools[0].to_string())
    );
    assert!(banners[8]["school_id"].is_null());
    let other_display = operations
        .execute(&root, Some(schools[1]), Command::Display)
        .await
        .unwrap();
    assert_eq!(other_display["banners"].as_array().unwrap().len(), 9);
    assert!(
        other_display["banners"]
            .as_array()
            .unwrap()
            .iter()
            .all(|item| item["school_id"] == schools[1].to_string())
    );
    let id = first["id"].as_str().unwrap().parse().unwrap();
    let mut update = input(&assets[0], "满额仍可编辑");
    update.revision = 1;
    update.active = false;
    operations
        .execute(
            &operator,
            Some(schools[0]),
            Command::Save {
                kind: "banner".into(),
                id: Some(id),
                input: update,
            },
        )
        .await
        .unwrap();
    operations
        .execute(
            &operator,
            Some(schools[0]),
            Command::Delete {
                kind: "banner".into(),
                id,
                revision: 2,
            },
        )
        .await
        .unwrap();
    operations
        .execute(
            &operator,
            Some(schools[0]),
            Command::Save {
                kind: "banner".into(),
                id: None,
                input: input(&assets[0], "删除后释放名额"),
            },
        )
        .await
        .unwrap();
    // QR configuration has its own quota, type identity, fallback and permissions.
    let mut square = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(512, 512)
        .write_to(&mut square, image::ImageFormat::Png)
        .unwrap();
    let mut qr_rows = Vec::new();
    for scope in [Some(schools[0]), None] {
        let asset = artwork
            .upload_scoped(
                &root,
                scope,
                square.get_ref().clone(),
                Default::default(),
                "operation.qrcode.create",
            )
            .await
            .unwrap()["image_ref"]
            .clone();
        let row = operations
            .execute(
                &root,
                scope,
                Command::Save {
                    kind: "qrcode".into(),
                    id: None,
                    input: input(&asset, "独立群二维码"),
                },
            )
            .await
            .unwrap();
        qr_rows.push((row, asset));
    }
    let qr_id = qr_rows[0].0["id"].as_str().unwrap().parse().unwrap();
    let combined = operations
        .execute(&root, Some(schools[0]), Command::Display)
        .await
        .unwrap();
    assert_eq!(combined["banners"].as_array().unwrap().len(), 9);
    assert_eq!(combined["qrcode"]["id"], qr_rows[0].0["id"]);
    let fallback = operations
        .execute(&root, Some(schools[1]), Command::Display)
        .await
        .unwrap();
    assert_eq!(fallback["banners"].as_array().unwrap().len(), 9);
    assert_eq!(fallback["qrcode"]["id"], qr_rows[1].0["id"]);
    let banner_id = combined["banners"][0]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    for (kind, wrong_id, asset) in [
        ("banner", qr_id, &assets[0]),
        ("qrcode", banner_id, &qr_rows[0].1),
    ] {
        let mut update = input(asset, "不得覆盖其他类型");
        update.revision = 1;
        assert!(matches!(
            operations
                .execute(
                    &root,
                    Some(schools[0]),
                    Command::Save {
                        kind: kind.into(),
                        id: Some(wrong_id),
                        input: update
                    }
                )
                .await,
            Err(Error::NotFound)
        ));
        assert!(matches!(
            operations
                .execute(
                    &root,
                    Some(schools[0]),
                    Command::Delete {
                        kind: kind.into(),
                        id: wrong_id,
                        revision: 1
                    }
                )
                .await,
            Err(Error::Conflict)
        ));
    }
    for (kind, id) in [("banner", banner_id), ("qrcode", qr_id)] {
        let row = operations
            .execute(
                &root,
                Some(schools[0]),
                Command::Get {
                    kind: kind.into(),
                    id,
                },
            )
            .await
            .unwrap();
        assert_eq!(row["revision"], 1);
    }
    assert!(matches!(
        operations
            .execute(
                &operator,
                Some(schools[0]),
                Command::Save {
                    kind: "qrcode".into(),
                    id: None,
                    input: input(&qr_rows[0].1, "广告授权不能创建群二维码")
                }
            )
            .await,
        Err(Error::Forbidden)
    ));
    let qr_operator_id = app
        .managed_accounts
        .bootstrap(
            "qr-only",
            "群二维码运营",
            "test-password-at-least-12",
            false,
        )
        .await
        .unwrap();
    let mut qr_authorization = authorization("operator", "0", true);
    for item in &mut qr_authorization.overrides {
        item.permission_key = item
            .permission_key
            .replace("operation.banner.", "operation.qrcode.");
    }
    app.school_permissions
        .save_authorization(&root, schools[0], qr_operator_id, qr_authorization)
        .await
        .unwrap();
    let (_, qr_operator) = IdentityRepository(app.pool.clone())
        .session(
            qr_operator_id,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let mut qr_update = input(&qr_rows[0].1, "满额广告不影响更新二维码");
    qr_update.revision = 1;
    operations
        .execute(
            &qr_operator,
            Some(schools[0]),
            Command::Save {
                kind: "qrcode".into(),
                id: Some(qr_id),
                input: qr_update,
            },
        )
        .await
        .unwrap();
    assert!(matches!(
        operations
            .execute(
                &qr_operator,
                Some(schools[0]),
                Command::Save {
                    kind: "banner".into(),
                    id: None,
                    input: input(&assets[0], "二维码授权不能创建广告")
                }
            )
            .await,
        Err(Error::Forbidden)
    ));
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn school_roles_need_platform_banner_authorization_and_revocation_is_immediate() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated URL required"),
    )
    .await
    .unwrap();
    let schema = format!("banner_auth_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root_id = app
        .managed_accounts
        .bootstrap("root", "平台管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, root) = IdentityRepository(app.pool.clone())
        .session(
            root_id,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &root,
            "需授权学校",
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
    image::DynamicImage::new_rgb8(1500, 500)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let artwork = linjian_api::schools::north::artwork::Service(
        linjian_api::schools::south::adapter::postgres::Repository(pool.clone()),
    );
    let asset = artwork
        .upload(
            &root,
            Some(school),
            png.get_ref().clone(),
            Default::default(),
        )
        .await
        .unwrap()["image_ref"]
        .clone();
    let operations = Service(Repository(pool.clone(), Default::default()));
    for role in ["admin", "operator"] {
        let uid = app
            .managed_accounts
            .bootstrap(role, role, "test-password-at-least-12", false)
            .await
            .unwrap();
        app.school_permissions
            .save_authorization(&root, school, uid, authorization(role, "0", false))
            .await
            .unwrap();
        let (token, actor) = IdentityRepository(app.pool.clone())
            .session(
                uid,
                SessionKind::AdminBrowser,
                Some("http://localhost:5173"),
            )
            .await
            .unwrap();
        let row = operations
            .execute(
                &root,
                Some(school),
                Command::Save {
                    kind: "banner".into(),
                    id: None,
                    input: input(&asset, role),
                },
            )
            .await
            .unwrap();
        let id = row["id"].as_str().unwrap().parse().unwrap();
        let mut updated = input(&asset, "修改广告");
        updated.revision = 1;
        for command in [
            Command::List {
                kind: "banner".into(),
                q: Default::default(),
            },
            Command::Save {
                kind: "banner".into(),
                id: None,
                input: input(&asset, "未授权创建"),
            },
            Command::Save {
                kind: "banner".into(),
                id: Some(id),
                input: updated.clone(),
            },
            Command::Delete {
                kind: "banner".into(),
                id,
                revision: 1,
            },
        ] {
            assert!(
                matches!(
                    operations.execute(&actor, Some(school), command).await,
                    Err(Error::Forbidden)
                ),
                "{role} must not inherit banner permissions"
            );
        }
        assert!(matches!(
            artwork
                .upload_scoped(
                    &actor,
                    Some(school),
                    png.get_ref().clone(),
                    Default::default(),
                    "operation.banner.create"
                )
                .await,
            Err(Error::Forbidden)
        ));
        assert!(matches!(
            app.school_permissions
                .save_authorization(&actor, school, uid, authorization(role, "1", true))
                .await,
            Err(Error::Forbidden)
        ));
        app.school_permissions
            .save_authorization(&root, school, uid, authorization(role, "1", true))
            .await
            .unwrap();
        let authorized = IdentityRepository(app.pool.clone())
            .authenticate(&token, SessionKind::AdminBrowser)
            .await
            .unwrap();
        operations
            .execute(
                &authorized,
                Some(school),
                Command::List {
                    kind: "banner".into(),
                    q: Default::default(),
                },
            )
            .await
            .unwrap();
        artwork
            .upload_scoped(
                &authorized,
                Some(school),
                png.get_ref().clone(),
                Default::default(),
                "operation.banner.create",
            )
            .await
            .unwrap();
        operations
            .execute(
                &authorized,
                Some(school),
                Command::Save {
                    kind: "banner".into(),
                    id: Some(id),
                    input: updated,
                },
            )
            .await
            .unwrap();
        operations
            .execute(
                &authorized,
                Some(school),
                Command::Delete {
                    kind: "banner".into(),
                    id,
                    revision: 2,
                },
            )
            .await
            .unwrap();
        operations
            .execute(
                &authorized,
                Some(school),
                Command::Save {
                    kind: "banner".into(),
                    id: None,
                    input: input(&asset, "已授权创建"),
                },
            )
            .await
            .unwrap();
        app.school_permissions
            .save_authorization(&root, school, uid, authorization(role, "2", false))
            .await
            .unwrap();
        // Even an actor authenticated before revocation cannot continue writing.
        assert!(matches!(
            operations
                .execute(
                    &authorized,
                    Some(school),
                    Command::Save {
                        kind: "banner".into(),
                        id: None,
                        input: input(&asset, "撤销后创建")
                    }
                )
                .await,
            Err(Error::Forbidden)
        ));
        let revoked = IdentityRepository(app.pool.clone())
            .authenticate(&token, SessionKind::AdminBrowser)
            .await
            .unwrap();
        assert!(!revoked.has_permission(school, "operation.banner.read"));
    }
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
