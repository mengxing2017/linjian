use crate::{IdentityRepository, isolated};
use linjian_api::{
    bootstrap,
    business::SessionKind,
    database,
    source_access::{
        configuration::ConnectionConfig,
        domain::Result,
        north::local::{BindingInput, school_bindings},
        south::{adapter::postgres::Repository, port::SourceVerifier},
    },
};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

struct Offline;

impl SourceVerifier for Offline {
    async fn check(
        &self,
        _origin: &str,
        _key: &str,
        _material: &str,
        _path: &str,
        _route: Option<&str>,
    ) -> Result<Value> {
        panic!("offline deactivation must not contact upstream");
    }
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn connection_replacement_invalidates_old_route_versions_and_allows_offline_deactivation() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_source_bindings_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, actor) = IdentityRepository(pool.clone())
        .session(
            root,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &actor,
            "来源绑定校",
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
    let store = Repository(pool.clone());
    let source = Uuid::new_v4();
    let config = || {
        ConnectionConfig::parse(
            "https://keeper.example.com".into(),
            "test-key".into(),
            linjian_api::source_access::domain::encode(&[1; 32]),
        )
        .unwrap()
        .unwrap()
    };
    let original = store
        .save(&actor, config(), source, json!({}))
        .await
        .unwrap();
    let connection = original["id"].as_str().unwrap().parse().unwrap();
    let input = |active| BindingInput {
        route_id: "route-a".into(),
        active,
    };
    let binding = store
        .bind(&actor, school, connection, input(true), 0, 1)
        .await
        .unwrap();

    let refreshed = store
        .save(&actor, config(), source, json!({}))
        .await
        .unwrap();
    assert_eq!(refreshed, json!({"id": connection, "revision": 2}));
    let revisions: (i64, i64) = sqlx::query_as(
        "SELECT b.revision, v.revision FROM school_source_bindings b JOIN source_connection_versions v ON v.id=b.connection_version WHERE b.school_id=$1",
    )
    .bind(school)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(revisions, (2, 2));

    for (route_revision, connection_revision) in [(1, 2), (2, 1)] {
        let error = store
            .bind(
                &actor,
                school,
                connection,
                input(false),
                route_revision,
                connection_revision,
            )
            .await
            .unwrap_err();
        assert_eq!(error.0, "revision_conflict");
    }
    let service = school_bindings::Service::new(store, Offline, || Ok(None));
    let disabled = service.bind(&actor, school, input(false), 2).await.unwrap();
    assert_eq!(disabled, json!({"id": binding["id"], "revision": 3}));
    let current = service
        .bindings(&actor, school)
        .await
        .unwrap()
        .binding
        .unwrap();
    assert_eq!(current.revision, 3);
    assert!(!current.active);

    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
