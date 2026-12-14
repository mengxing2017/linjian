use crate::{PgPool, Uuid, Value, bootstrap, database, isolated, json};
use linjian_api::{
    business::{Error, SessionKind},
    operations::{
        domain::home_entries::{Command as Home, Config},
        south::port::Command,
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
    let mut input: Config = serde_json::from_value(json!({"revision":0,"carousel":{"autoplay":false,"interval_seconds":7},"items":[{"id":entry_id,"title":"校内活动","icon_key":"star","promoted":true,"active":true,"starts_at":null,"ends_at":null,"action":{"kind":"internal_page","page":"feed","object_id":null}}]})).unwrap();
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
    assert!(
        display["home_entries"]["items"][1]["action"]["image_url"]
            .as_str()
            .unwrap()
            .ends_with(&format!("/{image_id}/image?revision=1"))
    );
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
    input.revision = 2;
    input.items[0].icon_tone = Some(None);
    let cleared = execute(school, Home::Publish(input.clone())).await.unwrap();
    assert!(cleared["config"]["items"][0]["icon_tone"].is_null());
    input.revision = 3;
    input.items.clear();
    assert_eq!(
        execute(school, Home::Publish(input)).await.unwrap()["config"]["revision"],
        4
    );
    let details: Vec<Value> = sqlx::query_scalar("SELECT detail FROM audit_events WHERE school_id=$1 AND action='operation.home_entry.publish'")
        .bind(school).fetch_all(&pool).await.unwrap();
    assert_eq!(details.len(), 4);
    assert!(details.iter().any(|detail| detail["after"]["revision"] == 4 && detail["after"]["items"] == json!([])));
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
