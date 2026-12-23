use super::workflow::{actor, save};
use crate::operations_fixture::{Command, Service};
use crate::{PgPool, Uuid, Value, bootstrap, database, isolated, json};
use linjian_api::{
    business::Actor,
    operations::{
        domain::services::{CatalogQuery, ServiceCommand},
        south::adapter::postgres::Repository,
    },
};

async fn setup() -> (PgPool, PgPool, String, Actor, Uuid, Value, Value) {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("operation_deletion_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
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
    (
        admin,
        pool,
        schema,
        root,
        school,
        json!({"kind":"builtin","name":"service"}),
        json!({"kind":"builtin","name":"school"}),
    )
}

async fn finish(admin: PgPool, pool: PgPool, schema: String) {
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

fn shortcut(image: Value) -> Value {
    json!({"revision":0,"title":"删除测试入口","subtitle":"","badge":"","image_ref":image,"note":null,"action":{"kind":"external","config":{"action":{"kind":"mini_program","short_link":"mp://StatusFixture"}}},"active":true,"featured":true,"sort_order":1,"starts_at":null,"ends_at":null})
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
async fn shortcut_deletion_updates_catalog_and_preserves_publications() {
    let (admin, pool, schema, root, school, platform, local) = setup().await;
    let ops = Service(Repository(pool.clone(), Default::default()));
    let local_entry = ops
        .execute(
            &root,
            Some(school),
            save("home-shortcuts", shortcut(local.clone()), None),
        )
        .await
        .unwrap();
    let global_entry = ops
        .execute(
            &root,
            None,
            save("home-shortcuts", shortcut(platform), None),
        )
        .await
        .unwrap();
    let id: Uuid = global_entry["id"].as_str().unwrap().parse().unwrap();
    sqlx::query("UPDATE operation_resources SET active=true WHERE id=$1")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    let local_id = local_entry["id"].as_str().unwrap().parse().unwrap();
    ops.execute(&root, Some(school), delete("home-shortcuts", local_id, 1))
        .await
        .unwrap();
    let before = ops
        .execute(
            &root,
            Some(school),
            Command::Services(ServiceCommand::Catalog(CatalogQuery::default())),
        )
        .await
        .unwrap();
    ops.execute(&root, None, delete("home-shortcuts", id, 1))
        .await
        .unwrap();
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
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM operation_resource_publications")
            .fetch_one(&pool)
            .await
            .unwrap(),
        2
    );
    finish(admin, pool, schema).await;
}
