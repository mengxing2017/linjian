use crate::operations_fixture::{Command, Service};
use crate::{PgPool, Uuid, Value, bootstrap, database, isolated, json};
use linjian_api::{
    business::{Actor, Page},
    operations::{
        domain::{
            Query,
            services::{CatalogQuery, ServiceCommand, ServiceTagInput},
        },
        south::adapter::postgres::Repository,
    },
};

struct Fixture {
    admin: PgPool,
    pool: PgPool,
    schema: String,
    app: bootstrap::Application,
    root: Actor,
    school: Uuid,
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn service_tags_sort_before_pagination_and_legacy_writes_keep_the_tag() {
    let fixture = Fixture::new().await;
    let operations = fixture.operations();
    let mut groups = Vec::new();
    for (name, sort_order) in [("学习工具", 20), ("常用服务", 10)] {
        let tag = operations
            .execute(
                &fixture.root,
                None,
                Command::Services(ServiceCommand::SaveTag {
                    id: None,
                    input: ServiceTagInput {
                        name: name.into(),
                        sort_order,
                        archived: false,
                        revision: 0,
                    },
                }),
            )
            .await
            .unwrap();
        groups.push(tag);
    }
    let mut entries = Vec::new();
    for (title, tag) in [
        ("课表", groups[0]["id"].clone()),
        ("圈圈", groups[1]["id"].clone()),
        ("校历", Value::Null),
    ] {
        let mut input = json!({"title":title,"revision":0,"subtitle":"","badge":"","image_ref":{"kind":"builtin","name":"school"},"note":null,"action":{"kind":"external","config":{"action":{"kind":"mini_program","short_link":"mp://StatusFixture"}}},"active":false,"featured":false,"sort_order":0,"starts_at":null,"ends_at":null,"category_tag_id":tag});
        let entry = operations
            .execute(
                &fixture.root,
                Some(fixture.school),
                super::workflow::save("home-shortcuts", input.clone(), None),
            )
            .await
            .unwrap();
        let id: Uuid = entry["id"].as_str().unwrap().parse().unwrap();
        input["revision"] = entry["revision"].clone();
        input["active"] = json!(true);
        input.as_object_mut().unwrap().remove("category_tag_id");
        let updated = operations
            .execute(
                &fixture.root,
                Some(fixture.school),
                super::workflow::save("home-shortcuts", input.clone(), Some(id)),
            )
            .await
            .unwrap();
        assert_eq!(updated["category_tag_id"], tag);
        entries.push((id, updated, input));
    }
    for (number, title) in [(1, "圈圈"), (2, "课表"), (3, "校历")] {
        let response = operations
            .execute(
                &fixture.root,
                Some(fixture.school),
                Command::Services(ServiceCommand::Catalog(CatalogQuery {
                    number: Some(number),
                    size: Some(1),
                    ..Default::default()
                })),
            )
            .await
            .unwrap();
        assert_eq!(response["items"][0]["title"], title);
    }
    let result = operations
        .execute(
            &fixture.root,
            Some(fixture.school),
            Command::Services(ServiceCommand::Catalog(CatalogQuery {
                search: Some("学习工具".into()),
                ..Default::default()
            })),
        )
        .await
        .unwrap();
    assert_eq!(result["items"].as_array().unwrap().len(), 1);
    assert_eq!(result["items"][0]["title"], "课表");
    let tag = &groups[1];
    operations
        .execute(
            &fixture.root,
            None,
            Command::Services(ServiceCommand::SaveTag {
                id: Some(tag["id"].as_str().unwrap().parse().unwrap()),
                input: ServiceTagInput {
                    name: "常用服务".into(),
                    sort_order: 10,
                    archived: true,
                    revision: 0,
                },
            }),
        )
        .await
        .unwrap();
    let (id, current, mut input) = entries.remove(1);
    let detail = operations
        .execute(
            &fixture.root,
            Some(fixture.school),
            Command::Services(ServiceCommand::Detail(id)),
        )
        .await
        .unwrap();
    assert!(detail["category_tag"].is_null());
    input["revision"] = current["revision"].clone();
    input["category_tag_id"] = Value::Null;
    let cleared = operations
        .execute(
            &fixture.root,
            Some(fixture.school),
            super::workflow::save("home-shortcuts", input, Some(id)),
        )
        .await
        .unwrap();
    assert!(cleared["category_tag_id"].is_null());
    fixture.close().await;
}

impl Fixture {
    async fn new() -> Self {
        let admin = PgPool::connect(
            &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
        )
        .await
        .unwrap();
        let schema = format!("operation_reads_{}", Uuid::new_v4().simple());
        let pool = isolated(&admin, &schema).await;
        database::migrate(&pool).await.unwrap();
        let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
        let root = super::workflow::actor(&app, "read-root").await;
        let school: Uuid = app
            .schools
            .create(
                &root,
                "无锁读取学校",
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
        Self {
            admin,
            pool,
            schema,
            app,
            root,
            school,
        }
    }

    fn operations(&self) -> Service {
        Service(Repository(self.pool.clone(), Default::default()))
    }

    async fn close(self) {
        self.pool.close().await;
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DROP SCHEMA {} CASCADE",
            self.schema
        )))
        .execute(&self.admin)
        .await
        .unwrap();
        self.admin.close().await;
    }
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn operation_reads_use_snapshots_without_creating_or_locking_configuration_rows() {
    let fixture = Fixture::new().await;
    let operations = fixture.operations();
    let display = operations
        .execute(&fixture.root, Some(fixture.school), Command::Display)
        .await
        .unwrap();
    assert_eq!(display["config_token"], "0:0");
    let catalog = operations
        .execute(
            &fixture.root,
            Some(fixture.school),
            Command::Services(ServiceCommand::Catalog(CatalogQuery::default())),
        )
        .await
        .unwrap();
    assert_eq!(catalog["token"], "0:0");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM operation_config_revisions")
            .fetch_one(&fixture.pool)
            .await
            .unwrap(),
        0
    );

    sqlx::query("INSERT INTO operation_config_revisions(id,revision) VALUES($1,2),($2,3)")
        .bind(Uuid::nil())
        .bind(fixture.school)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let mut blocker = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
        .bind(fixture.root.id)
        .fetch_one(&mut *blocker)
        .await
        .unwrap();
    sqlx::query("SELECT id FROM schools WHERE id=$1 FOR UPDATE")
        .bind(fixture.school)
        .fetch_one(&mut *blocker)
        .await
        .unwrap();
    sqlx::query("SELECT school_id FROM school_authorization_guards WHERE school_id=$1 FOR UPDATE")
        .bind(fixture.school)
        .fetch_one(&mut *blocker)
        .await
        .unwrap();
    sqlx::query("UPDATE operation_config_revisions SET revision=99")
        .execute(&mut *blocker)
        .await
        .unwrap();
    for command in [
        Command::Display,
        Command::Customer,
        Command::List {
            kind: "banner".into(),
            q: Query::default(),
        },
        Command::PostOptions {
            page: Page::default(),
            context: "operation.banner.create".into(),
        },
        Command::FeedbackList(Query::default()),
        Command::Services(ServiceCommand::Catalog(CatalogQuery::default())),
        Command::Services(ServiceCommand::ManageList {
            entity: "home-shortcuts".into(),
            query: CatalogQuery::default(),
        }),
    ] {
        let value = tokio::time::timeout(
            std::time::Duration::from_secs(1),
            operations.execute(&fixture.root, Some(fixture.school), command),
        )
        .await
        .expect("a read must not wait for an identity/configuration writer")
        .unwrap();
        if let Some(token) = value.get("token").or_else(|| value.get("config_token")) {
            assert_eq!(token, "2:3", "token must describe the committed snapshot");
        }
    }
    blocker.rollback().await.unwrap();
    sqlx::query("DELETE FROM sessions WHERE token_hash=$1")
        .bind(&fixture.root.session_hash)
        .execute(&fixture.pool)
        .await
        .unwrap();
    assert!(
        operations
            .execute(&fixture.root, Some(fixture.school), Command::Display)
            .await
            .is_err()
    );
    assert!(
        operations
            .execute(&fixture.root, None, Command::Customer)
            .await
            .is_err()
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn post_detail_returns_without_waiting_for_the_optional_browse_counter() {
    let fixture = Fixture::new().await;
    let post = fixture.app.community.post_commands.post(&fixture.root, fixture.school, None,
        serde_json::from_value(json!({"title":"计数不能阻塞正文","content":"当前正文","tags":[],"image_asset_ids":[]})).unwrap())
        .await.unwrap();
    let id: Uuid = post["id"].as_str().unwrap().parse().unwrap();
    let before_outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    let mut blocker = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM posts WHERE id=$1 FOR UPDATE")
        .bind(id)
        .fetch_one(&mut *blocker)
        .await
        .unwrap();
    let detail: Value = tokio::time::timeout(
        std::time::Duration::from_secs(1),
        fixture
            .app
            .community
            .posts
            .detail(&fixture.root, fixture.school, id),
    )
    .await
    .expect("content must not wait for a post-row writer")
    .unwrap();
    assert_eq!(detail["content"], "当前正文");
    assert_eq!(detail["browse"], 0);
    blocker.rollback().await.unwrap();
    let detail = fixture
        .app
        .community
        .posts
        .detail(&fixture.root, fixture.school, id)
        .await
        .unwrap();
    assert_eq!(detail["browse"], 1);
    let persisted: i64 = sqlx::query_scalar("SELECT browse FROM posts WHERE id=$1")
        .bind(id)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(persisted, 1);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&fixture.pool)
            .await
            .unwrap(),
        before_outbox
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn management_import_seed_and_outbox_reads_do_not_wait_for_writers() {
    use linjian_api::community::{
        domain::post_seed::SeedQuery, south::adapter::postgres::Repository as CommunityRepository,
    };
    let fixture = Fixture::new().await;
    let repository = CommunityRepository::new(fixture.pool.clone());
    let outbox = linjian_api::outbox::south::adapter::postgres::Repository(fixture.pool.clone());
    let post = fixture.app.community.post_commands.post(&fixture.root, fixture.school, None,
        serde_json::from_value(json!({"title":"管理读取快照","content":"不能等待写锁","tags":[],"image_asset_ids":[]})).unwrap())
        .await.unwrap();
    let post: Uuid = post["id"].as_str().unwrap().parse().unwrap();
    crate::approve_post(&fixture.pool, &fixture.root, post).await;
    let event: Uuid = sqlx::query_scalar(
        "SELECT id FROM forum_outbox WHERE post_id=$1 ORDER BY sequence DESC LIMIT 1",
    )
    .bind(post)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    let import = repository
        .import_preview(
            &fixture.root,
            fixture.school,
            "lock-test".into(),
            vec![],
            vec![
                serde_json::from_value(json!({"row":1,"message":"过期后应隐藏的导入内容"}))
                    .unwrap(),
            ],
        )
        .await
        .unwrap();
    sqlx::query("UPDATE post_import_jobs SET expires_at=now()-interval '1 second' WHERE id=$1")
        .bind(import.id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let seed = fixture.app.post_seeds.preview(&fixture.root, fixture.school,
        serde_json::from_value(json!({"name":"只读批次","authors":[{"key":"one","nickname":"仿真作者","avatar_id":2}],"rows":[{"author_key":"one","title":"批次正文","content":"读取批次不锁学校","tags":[],"display_published_at":"2026-01-02T09:00:00+08:00"}]})).unwrap())
        .await.unwrap();
    let batch: Uuid = seed["id"].as_str().unwrap().parse().unwrap();

    let mut blocker = fixture.pool.begin().await.unwrap();
    for (query, id) in [
        (
            "SELECT id FROM accounts WHERE id=$1 FOR UPDATE",
            fixture.root.id,
        ),
        (
            "SELECT id FROM schools WHERE id=$1 FOR UPDATE",
            fixture.school,
        ),
        (
            "SELECT school_id FROM school_authorization_guards WHERE school_id=$1 FOR UPDATE",
            fixture.school,
        ),
        ("SELECT id FROM posts WHERE id=$1 FOR UPDATE", post),
        (
            "SELECT id FROM post_import_jobs WHERE id=$1 FOR UPDATE",
            import.id,
        ),
        (
            "SELECT id FROM post_seed_batches WHERE id=$1 FOR UPDATE",
            batch,
        ),
        ("SELECT id FROM forum_outbox WHERE id=$1 FOR UPDATE", event),
    ] {
        sqlx::query(query)
            .bind(id)
            .fetch_one(&mut *blocker)
            .await
            .unwrap();
    }
    tokio::time::timeout(std::time::Duration::from_secs(2), async {
        repository
            .management_list(&fixture.root, fixture.school, Default::default())
            .await
            .unwrap();
        repository
            .management_detail(&fixture.root, fixture.school, post)
            .await
            .unwrap();
        repository
            .recommendation_preview(&fixture.root, fixture.school, post)
            .await
            .unwrap();
        assert!(
            !repository
                .recommendations(&fixture.root, fixture.school, post, None, Page::default())
                .await
                .unwrap()
                .is_empty()
        );
        let expired = repository
            .import_detail(&fixture.root, fixture.school, import.id)
            .await
            .unwrap();
        assert_eq!(expired.state, "expired");
        assert!(
            expired.rows.is_empty() && expired.errors.is_empty() && expired.row_labels.is_empty()
        );
        for (kind, id) in [
            ("batches", None),
            ("batches", Some(batch)),
            ("items", Some(batch)),
            ("authors", None),
            ("avatars", None),
        ] {
            fixture
                .app
                .post_seeds
                .read(
                    &fixture.root,
                    fixture.school,
                    kind,
                    id,
                    SeedQuery::default(),
                )
                .await
                .unwrap();
        }
        assert!(
            !outbox
                .list(&fixture.root, fixture.school, Page::default())
                .await
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            outbox
                .detail(&fixture.root, fixture.school, event)
                .await
                .unwrap()["id"],
            event.to_string()
        );
    })
    .await
    .expect("pure GETs must return snapshots while relevant rows are locked");
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT state FROM post_import_jobs WHERE id=$1")
            .bind(import.id)
            .fetch_one(&fixture.pool)
            .await
            .unwrap(),
        "preview"
    );
    blocker.rollback().await.unwrap();
    repository.cleanup_post_imports().await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT state FROM post_import_jobs WHERE id=$1")
            .bind(import.id)
            .fetch_one(&fixture.pool)
            .await
            .unwrap(),
        "expired"
    );

    sqlx::query("DELETE FROM sessions WHERE token_hash=$1")
        .bind(&fixture.root.session_hash)
        .execute(&fixture.pool)
        .await
        .unwrap();
    assert!(
        repository
            .management_detail(&fixture.root, fixture.school, post)
            .await
            .is_err()
    );
    assert!(
        repository
            .recommendation_preview(&fixture.root, fixture.school, post)
            .await
            .is_err()
    );
    assert!(
        repository
            .import_detail(&fixture.root, fixture.school, import.id)
            .await
            .is_err()
    );
    assert!(
        fixture
            .app
            .post_seeds
            .read(
                &fixture.root,
                fixture.school,
                "avatars",
                None,
                SeedQuery::default()
            )
            .await
            .is_err()
    );
    assert!(
        outbox
            .list(&fixture.root, fixture.school, Page::default())
            .await
            .is_err()
    );
    assert!(
        outbox
            .detail(&fixture.root, fixture.school, event)
            .await
            .is_err()
    );
    fixture.close().await;
}
