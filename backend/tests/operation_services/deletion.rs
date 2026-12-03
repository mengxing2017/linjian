use super::workflow::{actor, save};
use crate::{PgPool, Uuid, Value, bootstrap, database, isolated, json};
use linjian_api::{
    business::{Actor, Error},
    operations::{
        domain::services::{CatalogQuery, OverrideInput, Presentation, ServiceCommand},
        north::local::Service,
        south::{adapter::postgres::Repository, port::Command},
    },
};

async fn setup(upgrade: bool) -> (PgPool, PgPool, String, Actor, Uuid, Value, Value) {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("operation_deletion_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    if upgrade {
        for migration in database::MIGRATOR
            .iter()
            .filter(|migration| migration.version < 19)
        {
            sqlx::raw_sql(&migration.sql).execute(&pool).await.unwrap();
        }
    } else {
        database::migrate(&pool).await.unwrap();
    }
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = actor(&app, "operation-deletion-root").await;
    let school: Uuid = app
        .schools
        .create(
            &root,
            "删除一致性学校",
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
    let platform = media
        .upload(&root, None, png.get_ref().clone(), Default::default())
        .await
        .unwrap();
    let local = media
        .upload(&root, Some(school), png.into_inner(), Default::default())
        .await
        .unwrap();
    (
        admin,
        pool,
        schema,
        root,
        school,
        platform["image_ref"].clone(),
        local["image_ref"].clone(),
    )
}

async fn finish(admin: PgPool, pool: PgPool, schema: String) {
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

fn shortcut(image: Value, category: Option<Uuid>) -> Value {
    json!({"revision":0,"title":"删除测试入口","subtitle":"","badge":"","image_ref":image,"category_id":category,"cooperation_id":null,"action":{"kind":"none"},"active":true,"featured":true,"sort_order":1,"starts_at":null,"ends_at":null})
}

async fn category(ops: &Service<Repository>, actor: &Actor, school: Uuid) -> Uuid {
    ops.execute(
        actor,
        Some(school),
        save(
            "operation-service-categories",
            json!({"revision":0,"name":"本校分类","active":true,"sort_order":0}),
            None,
        ),
    )
    .await
    .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap()
}

fn delete(entity: &str, id: Uuid, revision: i64) -> Command {
    Command::Services(ServiceCommand::Delete {
        entity: entity.into(),
        id,
        revision,
    })
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn category_deletion_rejects_live_base_and_override_references_and_releases_deleted_ones() {
    let (admin, pool, schema, root, school, platform, local) = setup(false).await;
    let ops = Service(Repository(pool.clone(), Default::default()));
    let category = category(&ops, &root, school).await;
    let local_entry = ops
        .execute(
            &root,
            Some(school),
            save(
                "home-shortcuts",
                shortcut(local.clone(), Some(category)),
                None,
            ),
        )
        .await
        .unwrap();
    assert!(matches!(
        ops.execute(
            &root,
            Some(school),
            delete("operation-service-categories", category, 1)
        )
        .await,
        Err(Error::Invalid(_))
    ));
    let global_entry = ops
        .execute(
            &root,
            None,
            save("home-shortcuts", shortcut(platform, None), None),
        )
        .await
        .unwrap();
    let id: Uuid = global_entry["id"].as_str().unwrap().parse().unwrap();
    let catalog = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Catalog(CatalogQuery::default())),
        )
        .await
        .unwrap();
    ops.execute(
        &root,
        Some(school),
        Command::Services(ServiceCommand::Override {
            id,
            input: OverrideInput {
                revision: 0,
                token: catalog["token"].as_str().unwrap().into(),
                presentation: Presentation {
                    category_id: Some(Some(category)),
                    image_ref: Some(serde_json::from_value(local.clone()).unwrap()),
                    ..Default::default()
                },
            },
        }),
    )
    .await
    .unwrap();
    let local_id = local_entry["id"].as_str().unwrap().parse().unwrap();
    ops.execute(&root, Some(school), delete("home-shortcuts", local_id, 1))
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, Option<Uuid>>(
            "SELECT category_id FROM operation_resources WHERE id=$1"
        )
        .bind(local_id)
        .fetch_one(&pool)
        .await
        .unwrap(),
        None
    );
    assert!(matches!(
        ops.execute(
            &root,
            Some(school),
            delete("operation-service-categories", category, 1)
        )
        .await,
        Err(Error::Invalid(_))
    ));
    let before = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Catalog(CatalogQuery::default())),
        )
        .await
        .unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let other: Uuid = app
        .schools
        .create(
            &root,
            "另一覆盖学校",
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
    let other_catalog = ops
        .execute(
            &root,
            Some(other),
            Command::Services(ServiceCommand::Catalog(CatalogQuery::default())),
        )
        .await
        .unwrap();
    ops.execute(
        &root,
        Some(other),
        Command::Services(ServiceCommand::Override {
            id,
            input: OverrideInput {
                revision: 0,
                token: other_catalog["token"].as_str().unwrap().into(),
                presentation: Presentation {
                    title: Some("另一学校的标题".into()),
                    ..Default::default()
                },
            },
        }),
    )
    .await
    .unwrap();
    let local_revision: i64 =
        sqlx::query_scalar("SELECT revision FROM operation_config_revisions WHERE id=$1")
            .bind(school)
            .fetch_one(&pool)
            .await
            .unwrap();
    let other_revision: i64 =
        sqlx::query_scalar("SELECT revision FROM operation_config_revisions WHERE id=$1")
            .bind(other)
            .fetch_one(&pool)
            .await
            .unwrap();
    ops.execute(&root, None, delete("home-shortcuts", id, 1))
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM school_shortcut_overrides WHERE resource_id=$1"
        )
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap(),
        0
    );
    assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM file_asset_references WHERE object_type='school_shortcut_overrides'").fetch_one(&pool).await.unwrap(), 0);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT revision FROM operation_config_revisions WHERE id=$1")
            .bind(school)
            .fetch_one(&pool)
            .await
            .unwrap(),
        local_revision + 1
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT revision FROM operation_config_revisions WHERE id=$1")
            .bind(other)
            .fetch_one(&pool)
            .await
            .unwrap(),
        other_revision + 1
    );
    let after = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Catalog(CatalogQuery::default())),
        )
        .await
        .unwrap();
    assert_ne!(before["token"], after["token"]);
    assert!(after["items"].as_array().unwrap().is_empty());
    ops.execute(
        &root,
        Some(school),
        delete("operation-service-categories", category, 1),
    )
    .await
    .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM operation_resource_publications")
            .fetch_one(&pool)
            .await
            .unwrap(),
        2
    );
    finish(admin, pool, schema).await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn category_json_reference_serializes_with_concurrent_category_delete() {
    let (admin, pool, schema, root, school, platform, _) = setup(false).await;
    let ops = Service(Repository(pool.clone(), Default::default()));
    let category = category(&ops, &root, school).await;
    let entry = ops
        .execute(
            &root,
            None,
            save("home-shortcuts", shortcut(platform, None), None),
        )
        .await
        .unwrap();
    let id: Uuid = entry["id"].as_str().unwrap().parse().unwrap();
    let mut insert = pool.begin().await.unwrap();
    sqlx::query("INSERT INTO school_shortcut_overrides(id,school_id,resource_id,presentation) VALUES($1,$2,$3,$4)").bind(Uuid::new_v4()).bind(school).bind(id).bind(json!({"category_id":category})).execute(&mut *insert).await.unwrap();
    let deleting_pool = pool.clone();
    let mut deletion = tokio::spawn(async move {
        sqlx::query("DELETE FROM operation_service_categories WHERE id=$1")
            .bind(category)
            .execute(&deleting_pool)
            .await
    });
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(100), &mut deletion)
            .await
            .is_err(),
        "category deletion must wait for the JSON reference transaction"
    );
    insert.commit().await.unwrap();
    let error = deletion.await.unwrap().unwrap_err();
    assert_eq!(
        error.as_database_error().unwrap().constraint(),
        Some("shortcut_override_category")
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM operation_service_categories WHERE id=$1"
        )
        .bind(category)
        .fetch_one(&pool)
        .await
        .unwrap(),
        1
    );
    ops.execute(&root, None, delete("home-shortcuts", id, 1))
        .await
        .unwrap();
    let error = sqlx::query("INSERT INTO school_shortcut_overrides(id,school_id,resource_id,presentation) VALUES($1,$2,$3,'{}')").bind(Uuid::new_v4()).bind(school).bind(id).execute(&pool).await.unwrap_err();
    assert_eq!(
        error.as_database_error().unwrap().constraint(),
        Some("shortcut_override_live_resource")
    );
    finish(admin, pool, schema).await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn operation_deletion_upgrade_repairs_orphan_overrides_and_missing_categories() {
    let (admin, pool, schema, root, school, platform, local) = setup(true).await;
    let ops = Service(Repository(pool.clone(), Default::default()));
    let category = category(&ops, &root, school).await;
    let entry = ops
        .execute(
            &root,
            None,
            save("home-shortcuts", shortcut(platform.clone(), None), None),
        )
        .await
        .unwrap();
    let live = ops
        .execute(
            &root,
            None,
            save("home-shortcuts", shortcut(platform, None), None),
        )
        .await
        .unwrap();
    let id: Uuid = entry["id"].as_str().unwrap().parse().unwrap();
    let live_id: Uuid = live["id"].as_str().unwrap().parse().unwrap();
    for resource in [id, live_id] {
        sqlx::query("INSERT INTO school_shortcut_overrides(id,school_id,resource_id,presentation) VALUES($1,$2,$3,$4)").bind(Uuid::new_v4()).bind(school).bind(resource).bind(json!({"category_id":category,"image_ref":local})).execute(&pool).await.unwrap();
    }
    sqlx::query("UPDATE operation_resources SET deleted_at=now(),category_id=$2 WHERE id=$1")
        .bind(id)
        .bind(category)
        .execute(&pool)
        .await
        .unwrap();
    let missing = Uuid::new_v4();
    sqlx::query("UPDATE school_shortcut_overrides SET presentation=jsonb_set(presentation,'{category_id}',to_jsonb($1::uuid)) WHERE resource_id=$2").bind(missing).bind(live_id).execute(&pool).await.unwrap();
    let revision: i64 =
        sqlx::query_scalar("SELECT revision FROM operation_config_revisions WHERE id=$1")
            .bind(school)
            .fetch_one(&pool)
            .await
            .unwrap();
    let migration = database::MIGRATOR
        .iter()
        .find(|migration| migration.version == 19)
        .expect("operation lifecycle migration");
    sqlx::raw_sql(&migration.sql).execute(&pool).await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM school_shortcut_overrides WHERE resource_id=$1"
        )
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap(),
        0
    );
    let presentation: Value = sqlx::query_scalar(
        "SELECT presentation FROM school_shortcut_overrides WHERE resource_id=$1",
    )
    .bind(live_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(presentation["category_id"], Value::Null);
    assert_eq!(presentation["image_ref"], local);
    assert_eq!(
        sqlx::query_scalar::<_, Option<Uuid>>(
            "SELECT category_id FROM operation_resources WHERE id=$1"
        )
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap(),
        None
    );
    assert!(
        sqlx::query_scalar::<_, i64>("SELECT revision FROM operation_config_revisions WHERE id=$1")
            .bind(school)
            .fetch_one(&pool)
            .await
            .unwrap()
            > revision
    );
    assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM file_asset_references WHERE object_type='school_shortcut_overrides'").fetch_one(&pool).await.unwrap(), 1);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM operation_resource_publications")
            .fetch_one(&pool)
            .await
            .unwrap(),
        2
    );
    finish(admin, pool, schema).await;
}
