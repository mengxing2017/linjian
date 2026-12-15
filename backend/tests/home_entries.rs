use crate::{PgPool, Uuid, Value, bootstrap, database, isolated, json};
use linjian_api::{
    business::{Error, SessionKind},
    operations::{
        domain::home_entries::{Command as Home, Config},
        south::port::{Command, MediaRequest},
    },
};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn home_entries_are_school_scoped_revisioned_and_audited() {
    let admin = PgPool::connect(&std::env::var("LINJIAN_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("home_entries_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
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
    for name in ["快捷入口学校一", "快捷入口学校二"] {
        let school = app
            .schools
            .create(&root, name, 23.1, 113.3, ["广东省", "广州市", "天河区"])
            .await
            .unwrap();
        schools.push(school["id"].as_str().unwrap().parse::<Uuid>().unwrap());
    }
    let execute = |school, command| {
        app.operations
            .execute(&root, Some(school), Command::HomeEntries(command))
    };
    let school = schools[0];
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
    let asset = artwork
        .upload_scoped(
            &root,
            Some(school),
            png.into_inner(),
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
    let display = app
        .operations
        .execute(&root, Some(school), Command::Display)
        .await
        .unwrap();
    assert_eq!(
        display["home_entries"]["items"][0]["id"],
        entry_id.to_string()
    );
    assert_eq!(
        display["home_entries"]["items"][0]["icon_visual"],
        json!({"version":2,"asset_key":"star","tone":"rose"})
    );
    assert_eq!(
        display["home_entries"]["items"][0]["action"],
        json!({"kind":"mini_program","target_title":"校内活动"})
    );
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
    assert!(
        display["home_entries"]["items"][1]["action"]["image_url"]
            .as_str()
            .unwrap()
            .ends_with(&format!("/{image_id}/image?revision=1"))
    );
    let download = |school, revision| {
        app.operations.download(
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
    let other = app
        .operations
        .execute(&root, Some(schools[1]), Command::Display)
        .await
        .unwrap();
    assert_eq!(other["home_entries"]["items"], json!([]));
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
        "../migrations/0032_home_entry_short_links.sql"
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
    let display = app
        .operations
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
