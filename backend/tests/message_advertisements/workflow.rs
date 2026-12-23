use crate::{
    Body, PgPool, Request, SchoolFixtures, ServiceExt, StatusCode, Uuid, Value, approve_post,
    bootstrap, database, isolated, json, migration, to_bytes,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Actor, Error, SessionKind},
    content_publication::{
        domain::{Failure, Link, Preparation},
        north::local::worker::Worker,
        south::port::{MiniappLinkProvider, PreparationStore},
    },
    message_advertisements::{
        domain::{COMPOSITION_VERSION, Command, Composition, Filters, append},
        south::adapter::postgres::candidate,
    },
};
use serde::de::DeserializeOwned;

fn input<T: DeserializeOwned>(value: Value) -> T {
    serde_json::from_value(value).unwrap()
}
fn id(value: &Value) -> Uuid {
    value["id"].as_str().unwrap().parse().unwrap()
}
fn revision_action(config: &Value) -> Value {
    json!({"expected_config_version":config["version"],"expected_revision_version":config["candidate"]["version"]})
}

struct Fixture {
    admin: PgPool,
    pool: PgPool,
    schema: String,
    app: bootstrap::Application,
    root: Actor,
    manager: Actor,
    operator: Actor,
    manager_token: String,
    root_token: String,
    school: Uuid,
    other: Uuid,
}
impl Fixture {
    async fn new() -> Self {
        Self::with_migrator(&database::MIGRATOR).await
    }
    async fn with_migrator(migrator: &sqlx::migrate::Migrator) -> Self {
        let admin = PgPool::connect(
            &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated URL required"),
        )
        .await
        .unwrap();
        let schema = format!("message_advertisements_{}", Uuid::new_v4().simple());
        let pool = isolated(&admin, &schema).await;
        migrator.run(&pool).await.unwrap();
        let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
        let root_id = app
            .managed_accounts
            .bootstrap("ads-root", "平台管理", "test-password-at-least-12", true)
            .await
            .unwrap();
        let (root_token, root) = IdentityRepository(app.pool.clone())
            .session(
                root_id,
                SessionKind::AdminBrowser,
                Some("http://localhost:5173"),
            )
            .await
            .unwrap();
        let school = id(&app
            .schools
            .create(
                &root,
                "广告甲校",
                23.1,
                113.3,
                ["广东省", "广州市", "天河区"],
            )
            .await
            .unwrap());
        let other = id(&app
            .schools
            .create(
                &root,
                "广告乙校",
                23.1,
                113.3,
                ["广东省", "广州市", "天河区"],
            )
            .await
            .unwrap());
        let manager_id = app
            .managed_accounts
            .bootstrap(
                "ads-manager",
                "学校管理",
                "test-password-at-least-12",
                false,
            )
            .await
            .unwrap();
        let operator_id = app
            .managed_accounts
            .bootstrap(
                "ads-operator",
                "学校运营",
                "test-password-at-least-12",
                false,
            )
            .await
            .unwrap();
        app.grant(&root, school, manager_id, "admin").await.unwrap();
        app.grant(&root, school, operator_id, "operator")
            .await
            .unwrap();
        let (manager_token, manager) = IdentityRepository(app.pool.clone())
            .session(
                manager_id,
                SessionKind::AdminBrowser,
                Some("http://localhost:5173"),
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
        Self {
            admin,
            pool,
            schema,
            app,
            root,
            manager,
            operator,
            manager_token,
            root_token,
            school,
            other,
        }
    }
    async fn create(&self, content: &str) -> Value {
        self.app
            .message_advertisements
            .write(
                &self.manager,
                Some(self.school),
                None,
                None,
                Command::Create(input(json!({"content":content}))),
            )
            .await
            .unwrap()
    }
    async fn submit(&self, config: &Value) -> Value {
        self.app
            .message_advertisements
            .write(
                &self.manager,
                Some(self.school),
                Some(id(config)),
                Some(id(&config["candidate"])),
                Command::Submit(input(revision_action(config))),
            )
            .await
            .unwrap()
    }
    fn decision(&self, config: &Value, approve: bool) -> Command {
        Command::Decide(input(
            json!({"expected_config_version":config["version"],"expected_revision_version":config["candidate"]["version"],"review_digest":config["candidate"]["review_digest"],"decision":if approve {"approve"} else {"reject"},"reason":if approve {""} else {"请补充广告标识"}}),
        ))
    }
    async fn approve(&self, config: &Value) -> Value {
        self.app
            .message_advertisements
            .write(
                &self.root,
                None,
                None,
                Some(id(&config["candidate"])),
                self.decision(config, true),
            )
            .await
            .unwrap()
    }
    async fn edit(&self, config: &Value, content: &str) -> Value {
        self.app.message_advertisements.write(&self.manager, Some(self.school), Some(id(config)), None, Command::Draft(input(json!({"content":content,"expected_config_version":config["version"],"expected_revision_version":config["candidate"]["version"]})))).await.unwrap()
    }
    async fn delete(&self, config: &Value) -> Value {
        self.app
            .message_advertisements
            .write(
                &self.manager,
                Some(self.school),
                Some(id(config)),
                None,
                Command::Delete(input(json!({"expected_config_version":config["version"]}))),
            )
            .await
            .unwrap()
    }
    async fn selected(&self) -> Option<String> {
        let mut tx = self.pool.begin().await.unwrap();
        candidate(&mut tx, self.school)
            .await
            .unwrap()
            .map(|value| value.content)
    }
    async fn prepare_route(&self) {
        let connection = Uuid::new_v4();
        let source = Uuid::new_v4();
        sqlx::query("INSERT INTO source_connections(id,name,source_id,origin,key_id,checked_at) VALUES($1,'test',$2,'https://keeper.example.com','test-key',now())").bind(connection).bind(source).execute(&self.pool).await.unwrap();
        sqlx::query("INSERT INTO source_connection_versions(id,connection_id,revision,source_id,origin) VALUES($1,$2,1,$3,'https://keeper.example.com')").bind(Uuid::new_v4()).bind(connection).bind(source).execute(&self.pool).await.unwrap();
        sqlx::query("UPDATE source_active_configuration SET connection_id=$1")
            .bind(connection)
            .execute(&self.pool)
            .await
            .unwrap();
        linjian_api::source_access::south::adapter::postgres::Repository(self.pool.clone())
            .bind(
                &self.root,
                self.school,
                connection,
                linjian_api::source_access::north::local::BindingInput {
                    route_id: "ads-route".into(),
                    active: true,
                },
                0,
                1,
            )
            .await
            .unwrap();
    }
    async fn post(&self) -> Uuid {
        let post = self
            .app
            .community
            .post_management
            .management_write(
                &self.root,
                self.school,
                None,
                input(json!({"title":"","content":"原有消息正文","image_asset_ids":[],"tags":[]})),
            )
            .await
            .unwrap();
        approve_post(&self.pool, &self.root, post.post.id).await;
        sqlx::query_scalar(
            "SELECT id FROM forum_outbox WHERE post_id=$1 ORDER BY created_at DESC LIMIT 1",
        )
        .bind(post.post.id)
        .fetch_one(&self.pool)
        .await
        .unwrap()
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
async fn message_advertisements_platform_manages_without_school_admin_role() {
    let fixture = Fixture::new().await;
    for role in [None, Some("operator"), Some("member"), Some("revoked")] {
        if let Some(role) = role {
            sqlx::query("INSERT INTO school_memberships(school_id,account_id,role) VALUES($1,$2,$3) ON CONFLICT(school_id,account_id) DO UPDATE SET role=EXCLUDED.role")
                .bind(fixture.school).bind(fixture.root.id).bind(role).execute(&fixture.pool).await.unwrap();
        }
        let router = linjian_api::http::app_router(fixture.app.clone());
        let response = router.oneshot(Request::builder().method("POST")
            .uri(format!("/api/v1/schools/{}/message-advertisements", fixture.school))
            .header("Cookie", format!("linjian_session={}", fixture.root_token))
            .header("Origin", "http://localhost:5173")
            .header("X-CSRF-Token", &fixture.root.csrf)
            .header("Content-Type", "application/vnd.api+json")
            .body(Body::from(json!({"data":{"type":"school-message-advertisements","attributes":{"content":"平台新增广告"}}}).to_string()))
            .unwrap()).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK, "school role: {role:?}");
        let document: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 65536).await.unwrap()).unwrap();
        let mut created = document["data"]["attributes"].clone();
        created["id"] = document["data"]["id"].clone();
        assert_eq!(created["candidate"]["status"], "draft");
        assert!(fixture.selected().await.is_none());
        let edited = fixture.app.message_advertisements.write(
            &fixture.root, Some(fixture.school), Some(id(&created)), None,
            Command::Draft(input(json!({"content":"平台编辑广告","expected_config_version":created["version"],"expected_revision_version":created["candidate"]["version"]}))),
        ).await.unwrap();
        assert_eq!(edited["candidate"]["content"], "平台编辑广告");
        assert!(matches!(fixture.app.message_advertisements.write(
            &fixture.root, Some(fixture.school), Some(id(&edited)), None,
            Command::Draft(input(json!({"content":"过期版本","expected_config_version":created["version"],"expected_revision_version":created["candidate"]["version"]}))),
        ).await, Err(Error::Conflict)));
        assert!(matches!(
            fixture
                .app
                .message_advertisements
                .write(
                    &fixture.root,
                    Some(fixture.other),
                    Some(id(&edited)),
                    None,
                    Command::Delete(input(json!({"expected_config_version":edited["version"]}))),
                )
                .await,
            Err(Error::NotFound)
        ));
        let pending = fixture
            .app
            .message_advertisements
            .write(
                &fixture.root,
                Some(fixture.school),
                Some(id(&edited)),
                Some(id(&edited["candidate"])),
                Command::Submit(input(revision_action(&edited))),
            )
            .await
            .unwrap();
        assert_eq!(pending["candidate"]["status"], "pending");
        assert!(fixture.selected().await.is_none());
        assert!(matches!(fixture.app.message_advertisements.write(
            &fixture.root, Some(fixture.school), Some(id(&pending)), None,
            Command::Draft(input(json!({"content":"修改待审广告","expected_config_version":pending["version"],"expected_revision_version":pending["candidate"]["version"]}))),
        ).await, Err(Error::Conflict)));
        let withdrawn = fixture
            .app
            .message_advertisements
            .write(
                &fixture.root,
                Some(fixture.school),
                Some(id(&pending)),
                Some(id(&pending["candidate"])),
                Command::Withdraw(input(revision_action(&pending))),
            )
            .await
            .unwrap();
        assert!(withdrawn["candidate"].is_null());
        let deleted = fixture
            .app
            .message_advertisements
            .write(
                &fixture.root,
                Some(fixture.school),
                Some(id(&withdrawn)),
                None,
                Command::Delete(input(
                    json!({"expected_config_version":withdrawn["version"]}),
                )),
            )
            .await
            .unwrap();
        assert!(deleted["deleted_at"].is_string());
        assert!(
            fixture
                .app
                .message_advertisements
                .current(&fixture.root, fixture.school)
                .await
                .unwrap()
                .is_none()
        );
        let actions: Vec<String> = sqlx::query_scalar(
            "SELECT action FROM audit_events WHERE object_id=$1 ORDER BY created_at,id",
        )
        .bind(id(&created))
        .fetch_all(&fixture.pool)
        .await
        .unwrap();
        assert_eq!(
            actions,
            [
                "message_advertisement.create",
                "message_advertisement.draft.update",
                "message_advertisement.submit",
                "message_advertisement.withdraw",
                "message_advertisement.delete"
            ]
        );
    }
    let mut miniapp = fixture.root.clone();
    miniapp.session_kind = SessionKind::Miniapp;
    for actor in [&fixture.operator, &miniapp] {
        assert!(matches!(
            fixture
                .app
                .message_advertisements
                .write(
                    actor,
                    Some(fixture.school),
                    None,
                    None,
                    Command::Create(input(json!({"content":"非管理身份不能写入"}))),
                )
                .await,
            Err(Error::Forbidden)
        ));
    }
    sqlx::query("UPDATE accounts SET platform_admin=false WHERE id=$1")
        .bind(fixture.root.id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    assert!(matches!(
        fixture
            .app
            .message_advertisements
            .write(
                &fixture.root,
                Some(fixture.school),
                None,
                None,
                Command::Create(input(json!({"content":"已撤销平台身份"}))),
            )
            .await,
        Err(Error::Forbidden)
    ));
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn message_advertisements_workflow_scope_permissions_and_evidence() {
    let fixture = Fixture::new().await;
    assert!(
        fixture
            .app
            .message_advertisements
            .current(&fixture.manager, fixture.school)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        fixture
            .app
            .message_advertisements
            .current(&fixture.manager, fixture.other)
            .await
            .is_err()
    );
    assert!(
        fixture
            .app
            .message_advertisements
            .current(&fixture.operator, fixture.school)
            .await
            .is_err()
    );
    let draft = fixture.create("  【广告】打印服务😀  ").await;
    assert_eq!(draft["candidate"]["content"], "【广告】打印服务😀");
    assert!(fixture.selected().await.is_none());
    assert!(matches!(
        fixture
            .app
            .message_advertisements
            .write(
                &fixture.root,
                Some(fixture.school),
                None,
                None,
                Command::Create(input(json!({"content":"重复配置"})))
            )
            .await,
        Err(Error::Conflict)
    ));
    assert!(
        fixture
            .app
            .message_advertisements
            .write(
                &fixture.manager,
                Some(fixture.other),
                Some(id(&draft)),
                None,
                Command::Delete(input(json!({"expected_config_version":draft["version"]})))
            )
            .await
            .is_err()
    );
    let pending = fixture.submit(&draft).await;
    assert!(
        fixture
            .app
            .message_advertisements
            .write(
                &fixture.manager,
                None,
                None,
                Some(id(&pending["candidate"])),
                fixture.decision(&pending, true)
            )
            .await
            .is_err()
    );
    assert!(fixture.selected().await.is_none());
    let approved = fixture.approve(&pending).await;
    assert_eq!(
        fixture.selected().await.as_deref(),
        Some("【广告】打印服务😀")
    );
    let revision = id(&approved["current_revision"]);
    assert!(
        sqlx::query("UPDATE school_message_advertisement_revisions SET content='篡改' WHERE id=$1")
            .bind(revision)
            .execute(&fixture.pool)
            .await
            .is_err()
    );
    let draft = fixture.edit(&approved, "【广告】新服务").await;
    let pending = fixture.submit(&draft).await;
    assert_eq!(
        fixture.selected().await.as_deref(),
        Some("【广告】打印服务😀")
    );
    let rejected = fixture
        .app
        .message_advertisements
        .write(
            &fixture.root,
            None,
            None,
            Some(id(&pending["candidate"])),
            fixture.decision(&pending, false),
        )
        .await
        .unwrap();
    assert_eq!(rejected["current_revision"]["id"], revision.to_string());
    assert!(rejected["candidate"].is_null());
    let history = fixture
        .app
        .message_advertisements
        .history(
            &fixture.manager,
            fixture.school,
            id(&rejected),
            &Default::default(),
        )
        .await
        .unwrap();
    assert_eq!(history[0]["status"], "rejected");
    assert_eq!(history[0]["decision"]["reason"], "请补充广告标识");
    let audit: Value = sqlx::query_scalar("SELECT detail FROM audit_events WHERE object_id=$1 AND action='message_advertisement.reject'")
        .bind(id(&rejected)).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(audit["before_config_version"], pending["version"]);
    assert_eq!(audit["after_config_version"], rejected["version"]);
    assert_eq!(
        audit["before_revision"]["version"],
        pending["candidate"]["version"]
    );
    assert_eq!(audit["after_revision"]["version"], history[0]["version"]);
    assert_eq!(audit["before_revision"]["status"], "pending");
    assert_eq!(audit["after_revision"]["status"], "rejected");
    assert_eq!(audit["decision"], "reject");
    assert_eq!(audit["reason"], "请补充广告标识");
    assert!(audit.get("content").is_none());
    let draft = fixture.edit(&rejected, "【广告】再提交").await;
    let pending = fixture.submit(&draft).await;
    let deleted = fixture.delete(&pending).await;
    assert!(deleted["current_revision"].is_null());
    assert!(fixture.selected().await.is_none());
    assert!(matches!(
        fixture
            .app
            .message_advertisements
            .write(
                &fixture.root,
                None,
                None,
                Some(id(&pending["candidate"])),
                fixture.decision(&pending, true)
            )
            .await,
        Err(Error::Conflict)
    ));
    let replacement = fixture.create("【广告】新配置").await;
    assert_ne!(replacement["id"], deleted["id"]);
    assert!(fixture.selected().await.is_none());
    assert!(
        sqlx::query("UPDATE school_message_advertisements SET current_revision_id=$2 WHERE id=$1")
            .bind(id(&replacement))
            .bind(revision)
            .execute(&fixture.pool)
            .await
            .is_err()
    );
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(count, 0, "advertisement actions never publish posts");
    sqlx::query(
        "UPDATE school_memberships SET role='revoked' WHERE school_id=$1 AND account_id=$2",
    )
    .bind(fixture.school)
    .bind(fixture.manager.id)
    .execute(&fixture.pool)
    .await
    .unwrap();
    assert!(
        fixture
            .app
            .message_advertisements
            .write(
                &fixture.manager,
                Some(fixture.school),
                Some(id(&replacement)),
                None,
                Command::Delete(input(
                    json!({"expected_config_version":replacement["version"]})
                ))
            )
            .await
            .is_err()
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn message_advertisements_http_csrf_strict_inputs_and_platform_queue() {
    let fixture = Fixture::new().await;
    let router = linjian_api::http::app_router(fixture.app.clone());
    let path = format!("/api/v1/schools/{}/message-advertisements", fixture.school);
    for (origin, csrf, attributes) in [
        (
            "https://other.example",
            fixture.manager.csrf.as_str(),
            json!({"content":"广告"}),
        ),
        ("http://localhost:5173", "wrong", json!({"content":"广告"})),
        (
            "http://localhost:5173",
            fixture.manager.csrf.as_str(),
            json!({"content":"广告","status":"approved"}),
        ),
    ] {
        let response = router.clone().oneshot(Request::builder().method("POST").uri(&path).header("Cookie", format!("linjian_session={}",fixture.manager_token)).header("Origin",origin).header("X-CSRF-Token",csrf).header("Content-Type","application/vnd.api+json").body(Body::from(json!({"data":{"type":"school-message-advertisements","attributes":attributes}}).to_string())).unwrap()).await.unwrap();
        assert!(!response.status().is_success());
    }
    let response = router.clone().oneshot(Request::builder().method("POST").uri(&path)
        .header("Cookie",format!("linjian_session={}",fixture.manager_token)).header("Origin","http://localhost:5173")
        .header("X-CSRF-Token",&fixture.manager.csrf).header("Content-Type","application/vnd.api+json")
        .body(Body::from(json!({"data":{"type":"school-message-advertisements","attributes":{"content":"【广告】本校服务"}}}).to_string())).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let document: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 65536).await.unwrap()).unwrap();
    let mut draft = document["data"]["attributes"].clone();
    draft["id"] = document["data"]["id"].clone();
    fixture.submit(&draft).await;
    let list = fixture
        .app
        .message_advertisements
        .list(&fixture.root, &Filters::default())
        .await
        .unwrap();
    assert_eq!(list.len(), 1);
    let response=router.clone().oneshot(Request::builder().uri(format!("/api/v1/platform/message-advertisement-revisions?status=pending&school_id={}&page%5Bnumber%5D=1",fixture.school))
        .header("Cookie",format!("linjian_session={}",fixture.root_token)).body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let document: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 65536).await.unwrap()).unwrap();
    assert_eq!(document["data"].as_array().unwrap().len(), 1);
    assert!(
        fixture
            .app
            .message_advertisements
            .list(&fixture.manager, &Filters::default())
            .await
            .is_err()
    );
    let response = router.clone().oneshot(Request::builder().uri("/api/v1/platform/message-advertisement-revisions?status=pending&page%5Bnumber%5D=1").header("Cookie", format!("linjian_session={}",fixture.manager_token)).body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    fixture.close().await;
}

async fn wait_for_freeze_gate(pool: &PgPool, key: i64) {
    tokio::time::timeout(std::time::Duration::from_secs(15), async {
        loop {
            let waiting: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=0 AND objid=$1::bigint::oid AND NOT granted)")
                .bind(key).fetch_one(pool).await.unwrap();
            if waiting { return; }
            tokio::task::yield_now().await;
        }
    }).await.expect("freeze worker must reach the advisory test gate");
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn message_advertisements_live_permission_and_platform_removal() {
    let fixture = Fixture::new().await;
    let draft = fixture.create("【广告】待审内容").await;
    sqlx::query("INSERT INTO school_member_permission_overrides(school_id,account_id,permission_key,effect,updated_by) VALUES($1,$2,'school.message_advertisement.manage','deny',$3)")
        .bind(fixture.school).bind(fixture.manager.id).bind(fixture.root.id).execute(&fixture.pool).await.unwrap();
    assert!(
        fixture
            .app
            .message_advertisements
            .write(
                &fixture.manager,
                Some(fixture.school),
                Some(id(&draft)),
                Some(id(&draft["candidate"])),
                Command::Submit(input(revision_action(&draft)))
            )
            .await
            .is_err()
    );
    assert!(
        fixture
            .app
            .message_advertisements
            .current(&fixture.manager, fixture.school)
            .await
            .is_ok()
    );
    assert!(
        fixture
            .app
            .message_advertisements
            .write(
                &fixture.root,
                None,
                Some(id(&draft)),
                None,
                Command::Remove(input(
                    json!({"expected_config_version":draft["version"],"reason":""})
                ))
            )
            .await
            .is_err()
    );
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(fixture.school)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let removed = fixture
        .app
        .message_advertisements
        .write(
            &fixture.root,
            None,
            Some(id(&draft)),
            None,
            Command::Remove(input(
                json!({"expected_config_version":draft["version"],"reason":"平台下架"}),
            )),
        )
        .await
        .unwrap();
    assert!(removed["deleted_at"].is_string());
    assert_eq!(removed["deletion_reason"], "平台下架");
    assert!(removed["candidate"].is_null());
    let history = fixture
        .app
        .message_advertisements
        .history(
            &fixture.root,
            fixture.school,
            id(&draft),
            &Default::default(),
        )
        .await
        .unwrap();
    assert_eq!(history[0]["status"], "withdrawn");
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn message_advertisements_freeze_serializes_approval_and_deletion() {
    let fixture = Fixture::new().await;
    fixture.prepare_route().await;
    let first = fixture
        .approve(
            &fixture
                .submit(&fixture.create("【广告】旧版本").await)
                .await,
        )
        .await;
    let pending = fixture
        .submit(&fixture.edit(&first, "【广告】新版本").await)
        .await;
    let key = (Uuid::new_v4().as_u128() % i32::MAX as u128) as i64;
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!("CREATE FUNCTION test_freeze_advertisement_gate() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN PERFORM pg_advisory_xact_lock({key}::bigint); RETURN NEW; END$$; CREATE TRIGGER test_freeze_advertisement_gate BEFORE INSERT ON forum_message_advertisement_snapshots FOR EACH ROW EXECUTE FUNCTION test_freeze_advertisement_gate()")))
        .execute(&fixture.pool).await.unwrap();
    let event = fixture.post().await;
    let mut gate = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(key)
        .execute(&mut *gate)
        .await
        .unwrap();
    let freeze = {
        let worker = Worker::new(
            linjian_api::content_publication::south::adapter::postgres::Repository(
                fixture.pool.clone(),
            ),
        );
        tokio::spawn(async move { worker.run_with(&NoLink).await })
    };
    wait_for_freeze_gate(&fixture.pool, key).await;
    let review = {
        let service = fixture.app.message_advertisements.clone();
        let root = fixture.root.clone();
        let revision = id(&pending["candidate"]);
        let command = fixture.decision(&pending, true);
        tokio::spawn(async move {
            service
                .write(&root, None, None, Some(revision), command)
                .await
        })
    };
    gate.commit().await.unwrap();
    assert!(freeze.await.unwrap().unwrap());
    let approved = review.await.unwrap().unwrap();
    let content: String =
        sqlx::query_scalar("SELECT payload->>'content' FROM forum_outbox WHERE id=$1")
            .bind(event)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(content, "原有消息正文\n\n【广告】旧版本");
    assert_eq!(fixture.selected().await.as_deref(), Some("【广告】新版本"));

    let next = fixture.post().await;
    let mut gate = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(key)
        .execute(&mut *gate)
        .await
        .unwrap();
    let freeze = {
        let worker = Worker::new(
            linjian_api::content_publication::south::adapter::postgres::Repository(
                fixture.pool.clone(),
            ),
        );
        tokio::spawn(async move { worker.run_with(&NoLink).await })
    };
    wait_for_freeze_gate(&fixture.pool, key).await;
    let deletion = {
        let service = fixture.app.message_advertisements.clone();
        let manager = fixture.manager.clone();
        let school = fixture.school;
        tokio::spawn(async move {
            service
                .write(
                    &manager,
                    Some(school),
                    Some(id(&approved)),
                    None,
                    Command::Delete(input(
                        json!({"expected_config_version":approved["version"]}),
                    )),
                )
                .await
        })
    };
    gate.commit().await.unwrap();
    assert!(freeze.await.unwrap().unwrap());
    deletion.await.unwrap().unwrap();
    let content: String =
        sqlx::query_scalar("SELECT payload->>'content' FROM forum_outbox WHERE id=$1")
            .bind(next)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(content, "原有消息正文\n\n【广告】新版本");
    assert!(fixture.selected().await.is_none());
    fixture.close().await;
}

struct NoLink;
impl MiniappLinkProvider for NoLink {
    async fn generate(&self, _: &Preparation) -> Result<Link, Failure> {
        panic!("no additional link generation")
    }
}

async fn freeze_snapshot(
    fixture: &Fixture,
    preparation: &Preparation,
    approved: &Value,
    composition: &Composition,
    version: &str,
) -> Result<(), sqlx::Error> {
    let body = json!({"data":{"type":"source-events","id":preparation.id,"attributes":{
        "event_id":preparation.id,"schema_version":2,"route_id":preparation.route_id,
        "event_type":"content.upsert","occurred_at":preparation.occurred_at,
        "content":composition.content
    }}})
    .to_string();
    let mut transaction = fixture.pool.begin().await?;
    let frozen: bool =
        sqlx::query_scalar("SELECT forum_finalize_prepared_source($1,$2,NULL,$3,$4)")
            .bind(preparation.id)
            .bind(preparation.token)
            .bind(body)
            .bind(version)
            .fetch_one(&mut *transaction)
            .await?;
    assert!(frozen);
    sqlx::query("INSERT INTO forum_message_advertisement_snapshots(event_id,school_id,advertisement_id,revision_id,content,result,base_length,final_length,composition_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)")
        .bind(preparation.id).bind(fixture.school).bind(id(approved))
        .bind(id(&approved["current_revision"])).bind(approved["current_revision"]["content"].as_str().unwrap())
        .bind(composition.result).bind(composition.base_length as i32)
        .bind(composition.final_length as i32).bind(version)
        .execute(&mut *transaction).await?;
    transaction.commit().await
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn message_advertisements_snapshot_separator_budget_and_evidence() {
    let fixture = Fixture::new().await;
    fixture.prepare_route().await;
    let approved = fixture
        .approve(&fixture.submit(&fixture.create("😀").await).await)
        .await;
    let repository = linjian_api::content_publication::south::adapter::postgres::Repository(
        fixture.pool.clone(),
    );
    for base_length in [197, 198, 199] {
        let event = fixture.post().await;
        let preparation = repository.claim().await.unwrap().unwrap();
        assert_eq!(preparation.id, event);
        let composition = append(&"文".repeat(base_length), Some("😀"));
        freeze_snapshot(
            &fixture,
            &preparation,
            &approved,
            &composition,
            COMPOSITION_VERSION,
        )
        .await
        .unwrap();
        assert_eq!(
            composition.result,
            if base_length == 197 {
                "applied"
            } else {
                "message_budget_exceeded"
            }
        );
        assert_eq!(
            composition.final_length,
            if base_length == 197 { 200 } else { base_length }
        );
    }
    let event = fixture.post().await;
    let preparation = repository.claim().await.unwrap().unwrap();
    assert_eq!(preparation.id, event);
    for composition in [
        Composition {
            content: "文\n😀".into(),
            result: "applied",
            base_length: 1,
            final_length: 3,
        },
        Composition {
            content: "文\nx😀".into(),
            result: "applied",
            base_length: 1,
            final_length: 4,
        },
        Composition {
            content: "文".repeat(197),
            result: "message_budget_exceeded",
            base_length: 197,
            final_length: 197,
        },
    ] {
        let error = freeze_snapshot(
            &fixture,
            &preparation,
            &approved,
            &composition,
            COMPOSITION_VERSION,
        )
        .await
        .unwrap_err();
        assert_eq!(
            error.as_database_error().unwrap().code().as_deref(),
            Some("23514")
        );
        let unfrozen: bool =
            sqlx::query_scalar("SELECT request_body IS NULL FROM forum_outbox WHERE id=$1")
                .bind(event)
                .fetch_one(&fixture.pool)
                .await
                .unwrap();
        assert!(unfrozen);
    }
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn message_advertisements_separator_migration_preserves_legacy_bytes() {
    let previous = sqlx::migrate::Migrator {
        migrations: std::borrow::Cow::Owned(
            database::MIGRATOR
                .iter()
                .filter(|migration| migration.version < 18)
                .cloned()
                .collect(),
        ),
        ..sqlx::migrate::Migrator::DEFAULT
    };
    let fixture = Fixture::with_migrator(&previous).await;
    fixture.prepare_route().await;
    let approved = fixture
        .approve(&fixture.submit(&fixture.create("😀").await).await)
        .await;
    let event = fixture.post().await;
    let repository = linjian_api::content_publication::south::adapter::postgres::Repository(
        fixture.pool.clone(),
    );
    let preparation = repository.claim().await.unwrap().unwrap();
    assert_eq!(preparation.id, event);
    let content = "原有消息正文\n😀";
    let legacy = Composition {
        content: content.into(),
        result: "applied",
        base_length: "原有消息正文".chars().count(),
        final_length: content.chars().count(),
    };
    freeze_snapshot(
        &fixture,
        &preparation,
        &approved,
        &legacy,
        "summary-20-ad-tail-v1",
    )
    .await
    .unwrap();
    let before = migration::export(&fixture.pool, &fixture.app.media.0.1)
        .await
        .unwrap();
    database::migrate(&fixture.pool).await.unwrap();
    database::migrate(&fixture.pool).await.unwrap();
    let after = migration::export(&fixture.pool, &fixture.app.media.0.1)
        .await
        .unwrap();
    assert_eq!(before.digest, after.digest);
    let next = fixture.post().await;
    assert!(
        Worker::new(
            linjian_api::content_publication::south::adapter::postgres::Repository(
                fixture.pool.clone()
            )
        )
        .run_with(&NoLink)
        .await
        .unwrap()
    );
    let (content, version): (String, String) =
        sqlx::query_as("SELECT payload->>'content',message_version FROM forum_outbox WHERE id=$1")
            .bind(next)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(content, "原有消息正文\n\n😀");
    assert_eq!(version, "summary-20-ad-tail-v2");
    let snapshot = migration::export(&fixture.pool, &fixture.app.media.0.1)
        .await
        .unwrap();
    let target_schema = format!(
        "advertisement_separator_restore_{}",
        Uuid::new_v4().simple()
    );
    let target = isolated(&fixture.admin, &target_schema).await;
    database::migrate(&target).await.unwrap();
    migration::import(&target, &snapshot, false, &fixture.app.media.0.1)
        .await
        .unwrap();
    assert_eq!(
        snapshot.digest,
        migration::export(&target, &fixture.app.media.0.1)
            .await
            .unwrap()
            .digest
    );
    target.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "DROP SCHEMA {target_schema} CASCADE"
    )))
    .execute(&fixture.admin)
    .await
    .unwrap();
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn message_advertisements_freeze_atomic_snapshot_and_retry_bytes() {
    use linjian_api::outbox::south::{
        adapter::postgres::Repository as Deliveries, port::OutboxStore,
    };
    let fixture = Fixture::new().await;
    fixture.prepare_route().await;
    let pending = fixture
        .submit(&fixture.create("【广告】打印服务😀").await)
        .await;
    let approved = fixture.approve(&pending).await;
    let event = fixture.post().await;
    let worker = Worker::new(
        linjian_api::content_publication::south::adapter::postgres::Repository(
            fixture.pool.clone(),
        ),
    );
    assert!(worker.run_with(&NoLink).await.unwrap());
    let (body, hash): (String, String) =
        sqlx::query_as("SELECT request_body,body_sha256 FROM forum_outbox WHERE id=$1")
            .bind(event)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    let document: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(
        document["data"]["attributes"]["content"],
        "原有消息正文\n\n【广告】打印服务😀"
    );
    assert_eq!(document["data"]["attributes"].as_object().unwrap().len(), 6);
    assert_eq!(
        linjian_api::source_access::domain::digest(body.as_bytes()),
        hash
    );
    let snapshot: Value = sqlx::query_scalar(
        "SELECT to_jsonb(s) FROM forum_message_advertisement_snapshots s WHERE event_id=$1",
    )
    .bind(event)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(snapshot["revision_id"], approved["current_revision"]["id"]);
    assert_eq!(snapshot["result"], "applied");
    assert_eq!(snapshot["composition_version"], COMPOSITION_VERSION);
    assert!(
        sqlx::query(
            "UPDATE forum_message_advertisement_snapshots SET content='篡改' WHERE event_id=$1"
        )
        .bind(event)
        .execute(&fixture.pool)
        .await
        .is_err()
    );
    let deliveries = Deliveries(fixture.pool.clone());
    let first = deliveries.claim().await.unwrap().unwrap();
    assert_eq!(first.body, body);
    fixture.delete(&approved).await;
    sqlx::query("UPDATE forum_outbox SET lease_until=now()-interval '1 second' WHERE id=$1")
        .bind(event)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let retry = deliveries.claim().await.unwrap().unwrap();
    assert_eq!(retry.id, event);
    assert_eq!(retry.body, body);
    assert_eq!(retry.body_sha256, hash);
    let next = fixture.post().await;
    assert!(worker.run_with(&NoLink).await.unwrap());
    let next_content: String =
        sqlx::query_scalar("SELECT payload->>'content' FROM forum_outbox WHERE id=$1")
            .bind(next)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(next_content, "原有消息正文");
    let next_result: String = sqlx::query_scalar(
        "SELECT result FROM forum_message_advertisement_snapshots WHERE event_id=$1",
    )
    .bind(next)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(next_result, "no_approved_advertisement");
    let failing = fixture.post().await;
    sqlx::raw_sql("CREATE FUNCTION test_advertisement_snapshot_failure() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'injected failure'; END$$; CREATE TRIGGER test_advertisement_snapshot_failure BEFORE INSERT ON forum_message_advertisement_snapshots FOR EACH ROW EXECUTE FUNCTION test_advertisement_snapshot_failure()")
        .execute(&fixture.pool).await.unwrap();
    assert!(worker.run_with(&NoLink).await.is_err());
    let unfrozen: bool =
        sqlx::query_scalar("SELECT request_body IS NULL FROM forum_outbox WHERE id=$1")
            .bind(failing)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert!(unfrozen);
    sqlx::query(
        "DROP TRIGGER test_advertisement_snapshot_failure ON forum_message_advertisement_snapshots",
    )
    .execute(&fixture.pool)
    .await
    .unwrap();
    let snapshot = migration::export(&fixture.pool, &fixture.app.media.0.1)
        .await
        .unwrap();
    assert_eq!(snapshot.schema_version, 18);
    let mut obsolete: migration::Snapshot =
        serde_json::from_value(serde_json::to_value(&snapshot).unwrap()).unwrap();
    obsolete.schema_version = 6;
    assert!(
        matches!(migration::import(&fixture.pool,&obsolete,false,&fixture.app.media.0.1).await,
        Err(Error::Invalid(message)) if message.contains("版本"))
    );
    let target_schema = format!("message_advertisements_restore_{}", Uuid::new_v4().simple());
    let target = isolated(&fixture.admin, &target_schema).await;
    database::migrate(&target).await.unwrap();
    migration::import(&target, &snapshot, false, &fixture.app.media.0.1)
        .await
        .unwrap();
    let restored = migration::export(&target, &fixture.app.media.0.1)
        .await
        .unwrap();
    assert_eq!(snapshot.digest, restored.digest);
    target.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "DROP SCHEMA {target_schema} CASCADE"
    )))
    .execute(&fixture.admin)
    .await
    .unwrap();
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn message_advertisements_concurrent_creation_and_delete_before_approval() {
    let fixture = Fixture::new().await;
    let service = &fixture.app.message_advertisements;
    let (first, second) = tokio::join!(
        service.write(
            &fixture.manager,
            Some(fixture.school),
            None,
            None,
            Command::Create(input(json!({"content":"广告甲"})))
        ),
        service.write(
            &fixture.manager,
            Some(fixture.school),
            None,
            None,
            Command::Create(input(json!({"content":"广告乙"})))
        )
    );
    assert_eq!(usize::from(first.is_ok()) + usize::from(second.is_ok()), 1);
    let pending = fixture.submit(&first.or(second).unwrap()).await;
    let mut blocker = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM schools WHERE id=$1 FOR UPDATE")
        .bind(fixture.school)
        .fetch_one(&mut *blocker)
        .await
        .unwrap();
    let barrier = std::sync::Arc::new(tokio::sync::Barrier::new(2));
    let delete = {
        let application = fixture.app.clone();
        let manager = fixture.manager.clone();
        let school = fixture.school;
        let configuration = pending.clone();
        let barrier = barrier.clone();
        tokio::spawn(async move {
            barrier.wait().await;
            application
                .message_advertisements
                .write(
                    &manager,
                    Some(school),
                    Some(id(&configuration)),
                    None,
                    Command::Delete(input(
                        json!({"expected_config_version":configuration["version"]}),
                    )),
                )
                .await
        })
    };
    barrier.wait().await;
    sqlx::query("UPDATE school_message_advertisement_revisions SET status='withdrawn',version=version+1 WHERE id=$1").bind(id(&pending["candidate"])).execute(&mut *blocker).await.unwrap();
    sqlx::query("UPDATE school_message_advertisements SET current_revision_id=NULL,deleted_at=now(),deleted_by=$2,deletion_kind='school_delete',version=version+1 WHERE id=$1").bind(id(&pending)).bind(fixture.manager.id).execute(&mut *blocker).await.unwrap();
    blocker.commit().await.unwrap();
    let stale = service
        .write(
            &fixture.root,
            None,
            None,
            Some(id(&pending["candidate"])),
            fixture.decision(&pending, true),
        )
        .await;
    assert!(matches!(stale, Err(Error::Conflict)));
    assert!(matches!(delete.await.unwrap(), Err(Error::Conflict)));
    assert!(fixture.selected().await.is_none());
    fixture.close().await;
}
