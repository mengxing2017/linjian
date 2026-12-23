use crate::{
    Body, PgPool, Request, ServiceExt, StatusCode, Uuid, Value, bootstrap, database, isolated,
    json, to_bytes,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Error, SessionKind},
    miniapp_users::south::{adapter::postgres::Repository, port::ProfileStore},
    onboarding::domain::Command,
};

struct Fixture {
    admin: PgPool,
    pool: PgPool,
    schema: String,
    app: bootstrap::Application,
    school: Uuid,
}
impl Fixture {
    async fn new() -> Self {
        let admin = PgPool::connect(
            &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
        )
        .await
        .unwrap();
        let schema = format!("registration_profile_{}", Uuid::new_v4().simple());
        let pool = isolated(&admin, &schema).await;
        database::migrate(&pool).await.unwrap();
        let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
        let root = app
            .managed_accounts
            .bootstrap("profile-root", "管理员", "test-password-at-least-12", true)
            .await
            .unwrap();
        let (_, actor) = IdentityRepository(app.pool.clone())
            .session(
                root,
                SessionKind::AdminBrowser,
                Some("http://localhost:5173"),
            )
            .await
            .unwrap();
        let school = app
            .schools
            .create(
                &actor,
                "资料学校",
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
            school,
        }
    }
    async fn start(&self, openid: &str) -> Value {
        self.app
            .onboarding
            .start("registration-app", openid)
            .await
            .unwrap()
    }
    async fn confirm(&self, ticket: &str) -> Value {
        self.app
            .onboarding
            .command("confirm", command(json!({"ticket":ticket})))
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
fn command(value: Value) -> Command {
    serde_json::from_value(value).unwrap()
}
fn completion(ticket: &str, school: Uuid, key: Uuid, nickname: &str) -> Value {
    json!({"ticket":ticket,"school_id":school,"request_key":key,
        "profile":{"nickname":nickname,"avatar":{"kind":"default"}}})
}
#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn defaults_and_initial_profile_are_stable_atomic_and_idempotent() {
    let fixture = Fixture::new().await;
    let start = fixture.start("stable").await;
    let ticket = start["ticket"].as_str().unwrap();
    let url = start["registration_profile"]["default_avatar_url"]
        .as_str()
        .unwrap();
    assert!(url.starts_with("/api/v1/miniapp/default-avatar-assets/student-v1-"));
    assert_eq!(start["registration_profile"]["nickname_required"], true);
    assert_eq!(start["registration_profile"]["upload_allowed"], false);
    let prefix: String =
        sqlx::query_scalar("SELECT nickname_prefix FROM miniapp_registration_settings WHERE id=1")
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    let suggestion = start["registration_profile"]["suggested_nickname"]
        .as_str()
        .unwrap()
        .strip_prefix(&prefix)
        .unwrap();
    assert_eq!(suggestion.len(), 9);
    assert!(suggestion.bytes().all(|byte| byte.is_ascii_digit()));
    let router = linjian_api::http::app_router(fixture.app.clone());
    let response = router
        .clone()
        .oneshot(Request::get(url).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert!(
        response.headers()["content-type"]
            .to_str()
            .unwrap()
            .starts_with("image/")
    );
    let bytes = to_bytes(response.into_body(), 128 * 1024).await.unwrap();
    assert!(image::load_from_memory(&bytes).is_ok());
    let response = router
        .clone()
        .oneshot(
            Request::get("/api/v1/miniapp/default-avatar-assets/student-v1-99")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);

    let confirmed = fixture.confirm(ticket).await;
    assert_eq!(confirmed["registration_profile"]["default_avatar_url"], url);
    assert_eq!(confirmed["registration_profile"]["upload_allowed"], true);
    let status = fixture
        .app
        .onboarding
        .command("status", command(json!({"ticket":ticket})))
        .await
        .unwrap();
    assert_eq!(status["registration_profile"]["default_avatar_url"], url);
    assert!(
        status["registration_profile"]
            .get("suggested_nickname")
            .is_none()
    );
    let account: Uuid = sqlx::query_scalar("SELECT account_id FROM miniapp_identities WHERE app_id='registration-app' AND openid='stable'").fetch_one(&fixture.pool).await.unwrap();
    let before = Repository(fixture.pool.clone()).own(account).await.unwrap();
    assert_eq!(before.avatar_url.as_deref(), Some(url));

    for invalid in [
        json!({"ticket":ticket,"school_id":fixture.school,"request_key":Uuid::new_v4()}),
        completion(ticket, fixture.school, Uuid::new_v4(), "　 "),
        completion(ticket, fixture.school, Uuid::new_v4(), &"字".repeat(101)),
        completion(ticket, Uuid::new_v4(), Uuid::new_v4(), "不应保存"),
    ] {
        assert!(
            fixture
                .app
                .onboarding
                .command("complete", command(invalid))
                .await
                .is_err()
        );
    }
    assert_eq!(
        Repository(fixture.pool.clone())
            .own(account)
            .await
            .unwrap()
            .nickname,
        before.nickname
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sessions WHERE account_id=$1")
            .bind(account)
            .fetch_one(&fixture.pool)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM school_memberships WHERE account_id=$1")
            .bind(account)
            .fetch_one(&fixture.pool)
            .await
            .unwrap(),
        0
    );

    let competing = fixture.start("stable").await;
    let competing_ticket = competing["ticket"].as_str().unwrap();
    assert_eq!(competing["first_login"], true);
    let key = Uuid::new_v4();
    let input = completion(ticket, fixture.school, key, "  小林👩‍💻  ");
    let ready = fixture
        .app
        .onboarding
        .command("complete", command(input.clone()))
        .await
        .unwrap();
    assert_eq!(ready["state"], "ready");
    let profile = Repository(fixture.pool.clone()).own(account).await.unwrap();
    assert_eq!(profile.nickname, "小林👩‍💻");
    assert_eq!(profile.avatar_url.as_deref(), Some(url));
    assert_eq!(
        fixture
            .app
            .onboarding
            .command("complete", command(input))
            .await
            .unwrap(),
        ready
    );
    assert!(matches!(
        fixture
            .app
            .onboarding
            .command(
                "complete",
                command(completion(ticket, fixture.school, key, "改成另一个昵称"))
            )
            .await,
        Err(Error::Conflict)
    ));
    let mut other_avatar = completion(ticket, fixture.school, key, "小林👩‍💻");
    other_avatar["profile"]["avatar"] = json!({"kind":"uploaded","asset_id":Uuid::new_v4()});
    assert!(matches!(
        fixture
            .app
            .onboarding
            .command("complete", command(other_avatar))
            .await,
        Err(Error::Conflict)
    ));

    assert!(
        fixture
            .app
            .onboarding
            .command(
                "complete",
                command(completion(
                    competing_ticket,
                    fixture.school,
                    Uuid::new_v4(),
                    "不可抢写资料"
                ))
            )
            .await
            .is_err()
    );
    let second = fixture.start("stable").await;
    assert_eq!(second["first_login"], false);
    let second_ticket = second["ticket"].as_str().unwrap();
    assert!(
        fixture
            .app
            .onboarding
            .command(
                "complete",
                command(completion(
                    second_ticket,
                    fixture.school,
                    Uuid::new_v4(),
                    "不可覆盖"
                ))
            )
            .await
            .is_err()
    );
    let login = fixture.app.onboarding.command("complete", command(json!({"ticket":second_ticket,"school_id":fixture.school,"request_key":Uuid::new_v4()}))).await.unwrap();
    assert_eq!(login["state"], "ready");
    assert_eq!(
        Repository(fixture.pool.clone())
            .own(account)
            .await
            .unwrap()
            .nickname,
        "小林👩‍💻"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&fixture.pool)
            .await
            .unwrap(),
        0
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn personal_profile_selects_shared_defaults_and_preserves_upload_and_revision_rules() {
    let fixture = Fixture::new().await;
    let started = fixture.start("change-avatar").await;
    let ticket = started["ticket"].as_str().unwrap();
    fixture.confirm(ticket).await;
    let ready = fixture
        .app
        .onboarding
        .command(
            "complete",
            command(completion(ticket, fixture.school, Uuid::new_v4(), "换头像")),
        )
        .await
        .unwrap();
    let token = ready["access_token"].as_str().unwrap();
    let mini = fixture
        .app
        .request_auth
        .authenticate(token, SessionKind::Miniapp)
        .await
        .unwrap();
    let repo = Repository(fixture.pool.clone());
    let before = repo.own(mini.id).await.unwrap();
    let router = linjian_api::http::app_router(fixture.app.clone());
    let response = router
        .clone()
        .oneshot(
            Request::get("/api/v1/miniapp/default-avatars")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let catalog: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 128 * 1024).await.unwrap()).unwrap();
    assert_eq!(catalog["data"].as_array().unwrap().len(), 30);
    for (index, row) in catalog["data"].as_array().unwrap().iter().enumerate() {
        let key = format!("student-v1-{:02}", index + 1);
        assert_eq!(row["type"], "miniapp-default-avatars");
        assert_eq!(row["id"], key);
        assert_eq!(
            row["attributes"]["url"],
            format!("/api/v1/miniapp/default-avatar-assets/{key}")
        );
    }
    let send = |token: Option<&str>, attributes: Value| {
        let mut request = Request::builder()
            .method("PUT")
            .uri("/api/v1/miniapp/profile")
            .header("Content-Type", "application/vnd.api+json");
        if let Some(token) = token {
            request = request.header("Authorization", format!("Bearer {token}"));
        }
        request
            .body(Body::from(
                json!({"data":{"type":"miniapp-profiles","attributes":attributes}}).to_string(),
            ))
            .unwrap()
    };
    let input = json!({"nickname":"新昵称","avatar_asset_id":null,"default_avatar_key":"student-v1-30","revision":before.revision});
    assert_eq!(
        router
            .clone()
            .oneshot(send(None, input.clone()))
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let response = router
        .clone()
        .oneshot(send(Some(token), input.clone()))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 128 * 1024).await.unwrap()).unwrap();
    assert_eq!(
        body["data"]["attributes"]["avatar_url"],
        "/api/v1/miniapp/default-avatar-assets/student-v1-30"
    );
    let saved = repo.own(mini.id).await.unwrap();
    assert_eq!(saved.avatar_asset_id, None);
    assert_eq!(saved.revision, before.revision + 1);
    assert_eq!(saved.nickname, "新昵称");
    assert_eq!(
        router
            .clone()
            .oneshot(send(Some(token), input))
            .await
            .unwrap()
            .status(),
        StatusCode::CONFLICT
    );
    for key in [
        "student-v1-00",
        "student-v1-31",
        "../student-v1-01",
        "https://external/avatar",
    ] {
        let input = json!({"nickname":"不应保存","avatar_asset_id":null,"default_avatar_key":key,"revision":saved.revision});
        assert!(
            router
                .clone()
                .oneshot(send(Some(token), input))
                .await
                .unwrap()
                .status()
                .is_client_error()
        );
    }
    let mut image = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2, 2)
        .write_to(&mut image, image::ImageFormat::Png)
        .unwrap();
    let asset = repo
        .upload(&mini, image.into_inner(), fixture.app.options.files.clone())
        .await
        .unwrap();
    let mixed = json!({"nickname":"不应保存","avatar_asset_id":asset,"default_avatar_key":"student-v1-01","revision":saved.revision});
    assert!(
        router
            .clone()
            .oneshot(send(Some(token), mixed))
            .await
            .unwrap()
            .status()
            .is_client_error()
    );
    assert_eq!(repo.own(mini.id).await.unwrap().revision, saved.revision);
    let custom = json!({"nickname":"个人图片","avatar_asset_id":asset,"revision":saved.revision});
    assert_eq!(
        router
            .clone()
            .oneshot(send(Some(token), custom))
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        repo.own(mini.id).await.unwrap().avatar_asset_id,
        Some(asset)
    );
    assert_eq!(
        sqlx::query_scalar::<_, String>(
            "SELECT default_avatar_key FROM miniapp_users WHERE account_id=$1"
        )
        .bind(mini.id)
        .fetch_one(&fixture.pool)
        .await
        .unwrap(),
        "student-v1-30"
    );
    let custom_revision = repo.own(mini.id).await.unwrap().revision;
    let restore = json!({"nickname":"系统头像","avatar_asset_id":null,"default_avatar_key":"student-v1-02","revision":custom_revision});
    assert_eq!(
        router
            .clone()
            .oneshot(send(Some(token), restore))
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM file_asset_references WHERE asset_id=$1 AND object_type='miniapp_users'").bind(asset).fetch_one(&fixture.pool).await.unwrap(),0);
    let admin_id: Uuid =
        sqlx::query_scalar("SELECT id FROM accounts WHERE username='profile-root'")
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    let (_, admin) = IdentityRepository(fixture.app.pool.clone())
        .session(
            admin_id,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    assert_eq!(
        repo.detail(&admin, Some(fixture.school), mini.id)
            .await
            .unwrap()
            .avatar_url
            .as_deref(),
        Some("/api/v1/miniapp/default-avatar-assets/student-v1-02")
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&fixture.pool)
            .await
            .unwrap(),
        0
    );
    fixture.close().await;
}
