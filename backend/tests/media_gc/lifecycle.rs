use crate::{
    Body, PgPool, Request, SchoolFixtures, ServiceExt, StatusCode, Uuid, Value, approve_post,
    bootstrap, database, isolated, json, migration, phone_bindings_tests, to_bytes,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Actor, SessionKind},
    media::{
        config::Config,
        south::adapter::{filesystem::Files, lifecycle::FileLock},
    },
};
use std::path::PathBuf;

async fn feedback_with_image(f: &Fixture, url: &str) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO cases(id,school_id,account_id,kind,content,feedback_type,images) VALUES($1,$2,$3,'feedback','删除附件回归','bug_report',$4)")
        .bind(id).bind(f.school).bind(f.actor.id).bind(json!([url])).execute(&f.pool).await.unwrap();
    id
}

async fn delete_feedback(
    f: &Fixture,
    id: Uuid,
    revision: i64,
) -> linjian_api::business::Result<Value> {
    f.app
        .operation_feedback
        .execute(
            &f.actor,
            Some(f.school),
            linjian_api::operations::domain::FeedbackCommand::Delete { id, revision },
        )
        .await
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn feedback_deletion_releases_only_its_live_references_and_preserves_shared_assets() {
    let f = Fixture::new().await;
    let (asset, url) = f.upload_for("feedback_evidence").await;
    let first = feedback_with_image(&f, &url).await;
    let second = feedback_with_image(&f, &url).await;
    assert_eq!(f.refs(asset).await, 2);

    assert!(matches!(
        delete_feedback(&f, first, 99).await,
        Err(linjian_api::business::Error::Conflict)
    ));
    assert_eq!(f.refs(asset).await, 2);
    delete_feedback(&f, first, 1).await.unwrap();
    assert_eq!(f.refs(asset).await, 1);
    assert!(f.app.media.get(&f.actor, f.school, asset).await.is_ok());
    let gc: Option<chrono::DateTime<chrono::Utc>> =
        sqlx::query_scalar("SELECT gc_after FROM file_assets WHERE id=$1")
            .bind(asset)
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert!(gc.is_none());
    // Retain the historical row and URLs without treating them as active protection.
    let images: Value = sqlx::query_scalar("SELECT images FROM cases WHERE id=$1")
        .bind(first)
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert_eq!(images, json!([url]));

    delete_feedback(&f, second, 1).await.unwrap();
    assert_eq!(f.refs(asset).await, 0);
    assert!(f.app.media.get(&f.actor, f.school, asset).await.is_err());
    let scheduled: bool =
        sqlx::query_scalar("SELECT gc_after IS NOT NULL FROM file_assets WHERE id=$1")
            .bind(asset)
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert!(scheduled);
    assert!(delete_feedback(&f, second, 1).await.is_err());
    f.due(asset).await;
    f.cleanup_until(asset, "deleted").await;
    f.close().await;
}

struct Fixture {
    admin: PgPool,
    pool: PgPool,
    schema: String,
    root: PathBuf,
    app: bootstrap::Application,
    actor: Actor,
    token: String,
    school: Uuid,
}
impl Fixture {
    async fn new() -> Self {
        let admin = PgPool::connect(
            &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
        )
        .await
        .unwrap();
        let schema = format!("forum_gc_{}", Uuid::new_v4().simple());
        let pool = isolated(&admin, &schema).await;
        database::migrate(&pool).await.unwrap();
        let root = std::env::temp_dir().join(&schema);
        let files = Files::open(Config::local(root.clone())).unwrap();
        let options = bootstrap::Options {
            files,
            ..bootstrap::Options::local()
        };
        let app = bootstrap::build_application(pool.clone(), options);
        let account = app
            .managed_accounts
            .bootstrap("root", "清理测试", "test-password-at-least-12", true)
            .await
            .unwrap();
        let (token, actor) = IdentityRepository(app.pool.clone())
            .session(
                account,
                SessionKind::AdminBrowser,
                Some("http://localhost:5173"),
            )
            .await
            .unwrap();
        let school = app
            .schools
            .create(
                &actor,
                "清理测试校",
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
            root,
            app,
            actor,
            token,
            school,
        }
    }
    async fn upload(&self) -> (Uuid, String) {
        self.upload_for("post_image").await
    }
    async fn upload_for(&self, purpose: &str) -> (Uuid, String) {
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 2)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        let value = self
            .app
            .media
            .put(
                &self.actor,
                self.school,
                purpose,
                png.into_inner(),
                Uuid::new_v4(),
            )
            .await
            .unwrap();
        (
            value["id"].as_str().unwrap().parse().unwrap(),
            value["url"].as_str().unwrap().into(),
        )
    }
    async fn post(&self, url: &str) -> Value {
        self.app.community.post_commands.post(&self.actor,self.school,None,serde_json::from_value(json!({"title":"清理业务测试","content":"图片引用与删除","image_asset_ids":[url.rsplit('/').next().unwrap().parse::<Uuid>().unwrap()],"tags":["校园"]})).unwrap()).await.unwrap()
    }
    async fn delete(&self, post: &Value) {
        self.app
            .community
            .post_management
            .management_delete(
                &self.actor,
                self.school,
                post["id"].as_str().unwrap().parse().unwrap(),
                post["revision"].as_i64().unwrap(),
            )
            .await
            .unwrap();
    }
    async fn refs(&self, id: Uuid) -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM file_asset_references WHERE asset_id=$1")
            .bind(id)
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }
    async fn due(&self, id: Uuid) {
        sqlx::query("UPDATE file_assets SET gc_after=now()-interval '1 second',retry_at=now()-interval '1 second' WHERE id=$1").bind(id).execute(&self.pool).await.unwrap();
    }
    async fn state(&self, id: Uuid) -> String {
        sqlx::query_scalar("SELECT state FROM file_assets WHERE id=$1")
            .bind(id)
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }
    async fn cleanup_until(&self, id: Uuid, state: &str) {
        // Other integration tests may briefly hold the database-wide snapshot lock.
        for _ in 0..100 {
            self.app.media.0.cleanup().await.unwrap();
            if self.state(id).await == state {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        panic!("asset {id} failed to reach {state}");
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
        std::fs::remove_dir_all(self.root).unwrap();
    }
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn feedback_http_compresses_before_binding_and_retries_without_a_verified_phone() {
    use linjian_api::media::{domain::static_image, south::adapter::filesystem::digest};
    let fixture = Fixture::new().await;
    let account = linjian_api::miniapp_users::north::local::register(
        &linjian_api::miniapp_users::south::adapter::postgres::Repository(fixture.pool.clone()),
        "feedback-image-test-app",
        "feedback-image-test-openid",
    )
    .await
    .unwrap();
    fixture
        .app
        .grant(&fixture.actor, fixture.school, account, "member")
        .await
        .unwrap();
    let (token, _) = IdentityRepository(fixture.app.pool.clone())
        .session(account, SessionKind::Miniapp, None)
        .await
        .unwrap();
    let router = linjian_api::http::app_router(fixture.app.clone());
    let mut input = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(80, 60)
        .write_to(&mut input, image::ImageFormat::Png)
        .unwrap();
    let bytes = input.into_inner();
    let upload_key = Uuid::new_v4();
    let upload_path = format!(
        "/api/v1/schools/{}/media?purpose=feedback_evidence&key={upload_key}",
        fixture.school
    );
    let mut uploaded = Value::Null;
    for attempt in 0..2 {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(&upload_path)
                    .header("Authorization", format!("Bearer {token}"))
                    .header("Content-Type", "application/octet-stream")
                    .body(Body::from(bytes.clone()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let document: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 65536).await.unwrap()).unwrap();
        assert_eq!(status, StatusCode::OK, "{document}");
        if attempt == 0 {
            uploaded = document["data"].clone();
        } else {
            assert_eq!(document["data"], uploaded);
        }
    }
    let asset: Uuid = uploaded["id"].as_str().unwrap().parse().unwrap();
    let source = uploaded["attributes"]["url"].as_str().unwrap();
    let stored = std::fs::read(fixture.root.join(format!("{asset}.blob"))).unwrap();
    assert_ne!(stored, bytes);
    assert!(stored.len() <= static_image::MAX_STORED_BYTES);
    assert_eq!(
        image::guess_format(&stored).unwrap(),
        image::ImageFormat::Jpeg
    );
    assert_eq!(uploaded["attributes"]["mime_type"], "image/jpeg");
    assert_eq!(uploaded["attributes"]["size_bytes"], stored.len() as i64);
    let metadata: Value = sqlx::query_scalar("SELECT to_jsonb(f) FROM file_assets f WHERE id=$1")
        .bind(asset)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(metadata["sha256"], digest(&stored));
    assert_eq!(metadata["upload_sha256"], digest(&bytes));
    assert_eq!(metadata["processing_version"], "feedback_jpeg_v2");
    for invalid in [
        "mime_type='image/png'",
        "size_bytes=1048577",
        "processing_version='unknown'",
        "processing_version='post_jpeg_v1'",
        "processing_version='feedback_jpeg_v1'",
        "processing_version=NULL",
    ] {
        assert!(
            sqlx::query(sqlx::AssertSqlSafe(format!(
                "UPDATE file_assets SET {invalid} WHERE id=$1"
            )))
            .bind(asset)
            .execute(&fixture.pool)
            .await
            .is_err()
        );
    }
    let mut changed = bytes.clone();
    changed.push(0);
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(&upload_path)
                .header("Authorization", format!("Bearer {token}"))
                .header("Content-Type", "application/octet-stream")
                .body(Body::from(changed))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::CONFLICT);
    let submission_key = Uuid::new_v4();
    let payload = json!({"data":{"type":"feedback","attributes":{
        "feedback_type":"bug_report","content":"截图反馈","contact":"测试联系方式",
        "images":[source],"submission_key":submission_key
    }}});
    let mut feedback_id = Value::Null;
    for attempt in 0..2 {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/v1/schools/{}/feedback", fixture.school))
                    .header("Authorization", format!("Bearer {token}"))
                    .header("Content-Type", "application/vnd.api+json")
                    .body(Body::from(payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let document: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 65536).await.unwrap()).unwrap();
        assert_eq!(status, StatusCode::OK, "{document}");
        assert_eq!(document["data"]["attributes"]["submitted"], true);
        if attempt == 0 {
            feedback_id = document["data"]["id"].clone();
        } else {
            assert_eq!(document["data"]["id"], feedback_id);
        }
    }
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM cases WHERE account_id=$1 AND submission_key=$2")
            .bind(account)
            .bind(submission_key)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(count, 1);
    let response = router
        .oneshot(
            Request::builder()
                .uri(source)
                .header("Authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["content-type"], "image/jpeg");
    assert_eq!(
        to_bytes(response.into_body(), 2 * 1024 * 1024)
            .await
            .unwrap()
            .as_ref(),
        stored
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn feedback_upload_recovers_processed_assets_and_reuses_ready_files() {
    use linjian_api::media::south::adapter::filesystem::digest;
    let fixture = Fixture::new().await;
    let mut input = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(8, 6)
        .write_to(&mut input, image::ImageFormat::Png)
        .unwrap();
    let bytes = input.into_inner();
    let mut legacy_bytes = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut legacy_bytes, 72)
        .encode_image(&image::RgbImage::from_pixel(8, 6, image::Rgb([255; 3])))
        .unwrap();
    let asset = Uuid::new_v4();
    let key = Uuid::new_v4();
    sqlx::query("INSERT INTO file_assets(id,school_id,owner_id,purpose,store_id,mime_type,size_bytes,width,height,sha256,state,idempotency_key,expires_at,upload_sha256,processing_version) VALUES($1,$2,$3,'feedback_evidence',$4,'image/jpeg',$5,8,6,$6,'uploading',$7,now()+interval '1 day',$8,'feedback_jpeg_v2')")
        .bind(asset).bind(fixture.school).bind(fixture.actor.id).bind(fixture.app.media.0.1.store_id)
        .bind(legacy_bytes.len() as i64).bind(digest(&legacy_bytes)).bind(key).bind(digest(&bytes))
        .execute(&fixture.pool).await.unwrap();
    std::fs::write(fixture.root.join(format!("{asset}.tmp")), b"partial").unwrap();
    let uploaded = fixture
        .app
        .media
        .put(
            &fixture.actor,
            fixture.school,
            "feedback_evidence",
            bytes.clone(),
            key,
        )
        .await
        .unwrap();
    assert_eq!(uploaded["id"], asset.to_string());
    assert_eq!(
        std::fs::read(fixture.root.join(format!("{asset}.blob"))).unwrap(),
        legacy_bytes
    );
    let retried = fixture
        .app
        .media
        .put(
            &fixture.actor,
            fixture.school,
            "feedback_evidence",
            bytes,
            key,
        )
        .await
        .unwrap();
    assert_eq!(retried["id"], asset.to_string());
    assert_eq!(retried["mime_type"], "image/jpeg");
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn binary_upload_http_supports_both_sessions_and_recovers_interrupted_assets() {
    let fixture = Fixture::new().await;
    let account = linjian_api::miniapp_users::north::local::register(
        &linjian_api::miniapp_users::south::adapter::postgres::Repository(fixture.pool.clone()),
        "image-test-app",
        "image-test-openid",
    )
    .await
    .unwrap();
    fixture
        .app
        .grant(&fixture.actor, fixture.school, account, "member")
        .await
        .unwrap();
    let (mini_token, _) = IdentityRepository(fixture.app.pool.clone())
        .session(account, SessionKind::Miniapp, None)
        .await
        .unwrap();
    phone_bindings_tests::verify_fixture_phone(&fixture.pool, account).await;
    let router = linjian_api::http::app_router(fixture.app.clone());
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2, 2)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let bytes = png.into_inner();
    for mini in [false, true] {
        let key = Uuid::new_v4();
        let path = format!(
            "/api/v1/schools/{}/media?purpose=post_image&key={key}",
            fixture.school
        );
        let mut ids = Vec::new();
        for _attempt in 0..2 {
            let request = Request::builder()
                .method("POST")
                .uri(&path)
                .header("Content-Type", "application/octet-stream");
            let request = if mini {
                request.header("Authorization", format!("Bearer {mini_token}"))
            } else {
                request
                    .header("Cookie", format!("linjian_session={}", fixture.token))
                    .header("Origin", "http://localhost:5173")
                    .header("X-CSRF-Token", &fixture.actor.csrf)
            };
            let response = router
                .clone()
                .oneshot(request.body(Body::from(bytes.clone())).unwrap())
                .await
                .unwrap();
            let status = response.status();
            let document: Value =
                serde_json::from_slice(&to_bytes(response.into_body(), 65536).await.unwrap())
                    .unwrap();
            assert_eq!(status, StatusCode::OK, "{document}");
            ids.push(document["data"]["id"].clone());
            assert_eq!(document["data"]["attributes"]["width"], 2);
            assert_eq!(document["data"]["attributes"]["mime_type"], "image/jpeg");
            assert!(
                document["data"]["attributes"]["size_bytes"]
                    .as_u64()
                    .unwrap()
                    <= 1024 * 1024
            );
        }
        assert_eq!(ids[0], ids[1]);
    }
    let asset = Uuid::new_v4();
    let key = Uuid::new_v4();
    let processed =
        linjian_api::media::domain::post_image::prepare(&bytes, 8192, 8192, 24_000_000).unwrap();
    sqlx::query("INSERT INTO file_assets(id,school_id,owner_id,purpose,store_id,mime_type,size_bytes,width,height,sha256,state,idempotency_key,expires_at,upload_sha256,processing_version) VALUES($1,$2,$3,'post_image',$4,'image/jpeg',$5,2,2,$6,'uploading',$7,now()+interval '1 day',$8,'post_jpeg_v2')")
        .bind(asset).bind(fixture.school).bind(fixture.actor.id).bind(fixture.app.media.0.1.store_id)
        .bind(processed.bytes.len() as i64).bind(linjian_api::media::south::adapter::filesystem::digest(&processed.bytes)).bind(key)
        .bind(linjian_api::media::south::adapter::filesystem::digest(&bytes))
        .execute(&fixture.pool).await.unwrap();
    std::fs::write(fixture.root.join(format!("{asset}.tmp")), b"partial").unwrap();
    let recovered = fixture
        .app
        .media
        .put(
            &fixture.actor,
            fixture.school,
            "post_image",
            bytes.clone(),
            key,
        )
        .await
        .unwrap();
    assert_eq!(recovered["id"], asset.to_string());
    let (mime, stored) = fixture
        .app
        .media
        .get(&fixture.actor, fixture.school, asset)
        .await
        .unwrap();
    assert_eq!(mime, "image/jpeg");
    assert_eq!(stored, processed.bytes);
    assert_ne!(stored, bytes);
    let metadata: Value = sqlx::query_scalar("SELECT to_jsonb(f) FROM file_assets f WHERE id=$1")
        .bind(asset)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(
        metadata["upload_sha256"],
        linjian_api::media::south::adapter::filesystem::digest(&bytes)
    );
    assert_eq!(
        metadata["sha256"],
        linjian_api::media::south::adapter::filesystem::digest(&stored)
    );
    assert_eq!(metadata["size_bytes"], stored.len() as i64);
    let secondary: (String, i64) =
        sqlx::query_as("SELECT mime_type,size_bytes FROM media_assets WHERE id=$1")
            .bind(asset)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(secondary, (mime, stored.len() as i64));
    assert!(
        fixture
            .app
            .media
            .get(&fixture.actor, fixture.school, asset)
            .await
            .is_ok()
    );
    let concurrent_key = Uuid::new_v4();
    let (left, right) = tokio::join!(
        fixture.app.media.put(
            &fixture.actor,
            fixture.school,
            "post_image",
            bytes.clone(),
            concurrent_key
        ),
        fixture.app.media.put(
            &fixture.actor,
            fixture.school,
            "post_image",
            bytes.clone(),
            concurrent_key
        ),
    );
    assert_eq!(left.unwrap()["id"], right.unwrap()["id"]);
    let mut changed = bytes;
    changed.extend_from_slice(b"changed");
    assert!(matches!(
        fixture
            .app
            .media
            .put(&fixture.actor, fixture.school, "post_image", changed, key)
            .await,
        Err(linjian_api::business::Error::Conflict)
    ));
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn post_upload_caps_storage_metadata_and_enforces_processing() {
    use linjian_api::media::{domain::post_image, south::adapter::filesystem::digest};
    let fixture = Fixture::new().await;
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(8, 6)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let mut bytes = png.into_inner();
    bytes.resize(post_image::MAX_UPLOAD_BYTES, 0);
    let key = Uuid::new_v4();
    let uploaded = fixture
        .app
        .media
        .put(
            &fixture.actor,
            fixture.school,
            "post_image",
            bytes.clone(),
            key,
        )
        .await
        .unwrap();
    let id: Uuid = uploaded["id"].as_str().unwrap().parse().unwrap();
    let (mime, stored) = fixture
        .app
        .media
        .get(&fixture.actor, fixture.school, id)
        .await
        .unwrap();
    assert_eq!(mime, "image/jpeg");
    assert!(stored.len() <= post_image::MAX_STORED_BYTES);
    assert_eq!(uploaded["size_bytes"], stored.len() as i64);
    assert_eq!(
        (uploaded["width"].as_u64(), uploaded["height"].as_u64()),
        (Some(8), Some(6))
    );
    let row: Value = sqlx::query_scalar("SELECT to_jsonb(f) FROM file_assets f WHERE id=$1")
        .bind(id)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(row["sha256"], digest(&stored));
    assert_eq!(row["upload_sha256"], digest(&bytes));
    assert_eq!(row["processing_version"], post_image::PROCESSING_VERSION);
    assert_eq!(
        std::fs::read_dir(&fixture.root)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|entry| entry
                .path()
                .extension()
                .is_some_and(|extension| extension == "blob"))
            .count(),
        1
    );
    let mut changed = bytes.clone();
    *changed.last_mut().unwrap() = 1;
    assert!(matches!(
        fixture
            .app
            .media
            .put(&fixture.actor, fixture.school, "post_image", changed, key)
            .await,
        Err(linjian_api::business::Error::Conflict)
    ));
    bytes.push(0);
    let response = linjian_api::http::app_router(fixture.app.clone())
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!(
                    "/api/v1/schools/{}/media?purpose=post_image&key={}",
                    fixture.school,
                    Uuid::new_v4()
                ))
                .header("Content-Type", "application/octet-stream")
                .header("Cookie", format!("linjian_session={}", fixture.token))
                .header("Origin", "http://localhost:5173")
                .header("X-CSRF-Token", &fixture.actor.csrf)
                .body(Body::from(bytes.clone()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    let error: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 65536).await.unwrap()).unwrap();
    assert_eq!(error["errors"][0]["code"], "payload_too_large");
    assert!(
        sqlx::query("UPDATE file_assets SET size_bytes=1048577 WHERE id=$1")
            .bind(id)
            .execute(&fixture.pool)
            .await
            .is_err()
    );
    for invalid in [
        "upload_sha256=NULL",
        "upload_sha256='invalid'",
        "processing_version='unknown'",
        "processing_version='post_jpeg_v1'",
        "processing_version='feedback_jpeg_v1'",
        "processing_version=NULL",
        "mime_type='image/png'",
        "size_bytes=0",
    ] {
        assert!(
            sqlx::query(sqlx::AssertSqlSafe(format!(
                "UPDATE file_assets SET {invalid} WHERE id=$1"
            )))
            .bind(id)
            .execute(&fixture.pool)
            .await
            .is_err(),
            "invalid post asset metadata must be rejected: {invalid}"
        );
    }
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn ordered_assets_reorder_invalidates_review_and_preserves_snapshot_files() {
    let fixture = Fixture::new().await;
    let (first, first_url) = fixture.upload().await;
    let (second, _) = fixture.upload().await;
    let post = fixture.app.community.post_commands.post(&fixture.actor, fixture.school, None,
        serde_json::from_value(json!({"title":"图片顺序","content":"正文","image_asset_ids":[first,second],"tags":[]})).unwrap()).await.unwrap();
    let post_id: Uuid = post["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(post["images"][0], first_url);
    assert_eq!(post["image_items"][1]["asset_id"], second.to_string());
    let approved = approve_post(&fixture.pool, &fixture.actor, post_id).await;
    let revision = approved["revision"].as_i64().unwrap();
    let before: i64 = sqlx::query_scalar("SELECT content_revision FROM posts WHERE id=$1")
        .bind(post_id)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    let changed = fixture.app.community.post_commands.post(&fixture.actor, fixture.school, Some(post_id),
        serde_json::from_value(json!({"title":"图片顺序","content":"正文","image_asset_ids":[second,first],"tags":[],"revision":revision})).unwrap()).await.unwrap();
    assert_eq!(changed["audit_status"], "pending");
    let after: i64 = sqlx::query_scalar("SELECT content_revision FROM posts WHERE id=$1")
        .bind(post_id)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(after, before + 1);
    let frozen: Vec<Uuid> = sqlx::query_scalar(
        "SELECT asset_id FROM publication_snapshot_images WHERE post_id=$1 ORDER BY position",
    )
    .bind(post_id)
    .fetch_all(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(frozen, vec![first, second]);
    assert!(
        sqlx::query("DELETE FROM publication_snapshot_images WHERE post_id=$1")
            .bind(post_id)
            .execute(&fixture.pool)
            .await
            .is_err()
    );
    let mut invalid = fixture.pool.begin().await.unwrap();
    sqlx::query("UPDATE post_images SET position=8 WHERE post_id=$1 AND position=0")
        .bind(post_id)
        .execute(&mut *invalid)
        .await
        .unwrap();
    assert!(invalid.commit().await.is_err());
    let target = fixture
        .app
        .community
        .post_commands
        .post(
            &fixture.actor,
            fixture.school,
            None,
            serde_json::from_value(
                json!({"title":"另一个帖子","content":"正文","image_asset_ids":[],"tags":[]}),
            )
            .unwrap(),
        )
        .await
        .unwrap();
    let target_id: Uuid = target["id"].as_str().unwrap().parse().unwrap();
    let mut invalid = fixture.pool.begin().await.unwrap();
    sqlx::query("UPDATE post_images SET post_id=$2 WHERE post_id=$1")
        .bind(post_id)
        .bind(target_id)
        .execute(&mut *invalid)
        .await
        .unwrap();
    sqlx::query("UPDATE posts SET image_digest=linjian_post_image_key(id) WHERE id=$1")
        .bind(target_id)
        .execute(&mut *invalid)
        .await
        .unwrap();
    assert!(invalid.commit().await.is_err());
    let unchanged = fixture.app.community.post_commands.post(&fixture.actor, fixture.school, Some(post_id),
        serde_json::from_value(json!({"title":"图片顺序","content":"正文","image_asset_ids":[second,first],"tags":[],"revision":changed["revision"]})).unwrap()).await.unwrap();
    assert_eq!(unchanged["revision"], changed["revision"]);
    assert!(fixture.app.community.post_commands.post(&fixture.actor, fixture.school, Some(post_id),
        serde_json::from_value(json!({"title":"图片顺序","content":"正文","image_asset_ids":[first,first],"tags":[],"revision":changed["revision"]})).unwrap()).await.is_err());
    fixture.delete(&changed).await;
    assert_eq!(fixture.refs(first).await, 1);
    assert_eq!(fixture.refs(second).await, 1);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn deletion_sharing_grace_and_no_preview_resurrection() {
    let f = Fixture::new().await;
    let (id, url) = f.upload().await;
    assert!(f.app.media.get(&f.actor, f.school, id).await.is_ok());
    let (mime, thumbnail) = f
        .app
        .media
        .feed_thumbnail(&f.actor, f.school, id)
        .await
        .unwrap();
    assert_eq!(mime, "image/jpeg");
    assert_eq!(
        image::guess_format(&thumbnail).unwrap(),
        image::ImageFormat::Jpeg
    );
    assert!(
        f.app
            .media
            .feed_thumbnail(&f.actor, Uuid::new_v4(), id)
            .await
            .is_err()
    );
    let a = f.post(&url).await;
    let b = f.post(&url).await;
    assert_eq!(f.refs(id).await, 2);
    assert!(
        f.app
            .community
            .post_management
            .management_delete(
                &f.actor,
                f.school,
                a["id"].as_str().unwrap().parse().unwrap(),
                9999
            )
            .await
            .is_err()
    );
    assert_eq!(f.refs(id).await, 2);
    sqlx::raw_sql("CREATE FUNCTION reject_gc_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test audit failure'; END $$; CREATE TRIGGER reject_gc_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION reject_gc_audit()")
        .execute(&f.pool).await.unwrap();
    assert!(
        f.app
            .community
            .post_management
            .management_delete(
                &f.actor,
                f.school,
                a["id"].as_str().unwrap().parse().unwrap(),
                a["revision"].as_i64().unwrap()
            )
            .await
            .is_err()
    );
    assert_eq!(
        f.refs(id).await,
        2,
        "audit failure must roll back reference removal"
    );
    sqlx::query("DROP TRIGGER reject_gc_audit ON audit_events")
        .execute(&f.pool)
        .await
        .unwrap();
    f.delete(&a).await;
    assert_eq!(f.refs(id).await, 1);
    f.app.media.0.cleanup().await.unwrap();
    assert!(f.root.join(format!("{id}.blob")).is_file());
    f.delete(&b).await;
    assert_eq!(f.refs(id).await, 0);
    let grace: bool = sqlx::query_scalar(
        "SELECT ever_bound AND gc_after>now()+interval '23 hours' FROM file_assets WHERE id=$1",
    )
    .bind(id)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert!(grace);
    assert!(f.app.media.get(&f.actor, f.school, id).await.is_err());
    assert!(
        f.app
            .media
            .feed_thumbnail(&f.actor, f.school, id)
            .await
            .is_err()
    );
    assert!(
        f.app
            .media
            .0
            .lease(&f.actor, f.school, Uuid::new_v4(), vec![id])
            .await
            .is_err()
    );
    assert!(
        f.app
            .community.post_commands
            .post(
                &f.actor,
                f.school,
                None,
                serde_json::from_value(
                    json!({"title":"不可复活","content":"旧图片","image_asset_ids":[url.rsplit('/').next().unwrap().parse::<Uuid>().unwrap()],"tags":[]})
                )
                .unwrap()
            )
            .await
            .is_err()
    );
    let before: Value =
        sqlx::query_scalar("SELECT to_jsonb(gc_after) FROM file_assets WHERE id=$1")
            .bind(id)
            .fetch_one(&f.pool)
            .await
            .unwrap();
    sqlx::query("UPDATE posts SET browse=browse+1 WHERE id=$1")
        .bind(a["id"].as_str().unwrap().parse::<Uuid>().unwrap())
        .execute(&f.pool)
        .await
        .unwrap();
    f.app.media.0.cleanup().await.unwrap();
    let after: Value = sqlx::query_scalar("SELECT to_jsonb(gc_after) FROM file_assets WHERE id=$1")
        .bind(id)
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert_eq!(before, after);
    assert_eq!(f.refs(id).await, 0);
    f.due(id).await;
    f.cleanup_until(id, "deleted").await;
    assert!(!f.root.join(format!("{id}.blob")).exists());
    let (status_id, status_url) = f.upload().await;
    let post = f.post(&status_url).await;
    let pid = post["id"].as_str().unwrap().parse().unwrap();
    let hidden = f
        .app
        .community
        .post_management
        .management_status(
            &f.actor,
            f.school,
            pid,
            serde_json::from_value(
                json!({"revision":post["revision"],"visibility":"hidden","reason":""}),
            )
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(f.refs(status_id).await, 1);
    f.app
        .community
        .post_management
        .management_delete(&f.actor, f.school, pid, hidden.post.revision)
        .await
        .unwrap();
    assert_eq!(f.refs(status_id).await, 0);
    f.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn draft_expiry_and_immutable_history_protect_files() {
    let f = Fixture::new().await;
    let (id, url) = f.upload().await;
    let post = f.post(&url).await;
    let draft = Uuid::new_v4();
    f.app
        .media
        .0
        .lease(&f.actor, f.school, draft, vec![id])
        .await
        .unwrap();
    f.delete(&post).await;
    assert!(f.app.media.get(&f.actor, f.school, id).await.is_ok());
    assert!(
        sqlx::query_scalar::<_, bool>("SELECT gc_after IS NULL FROM file_assets WHERE id=$1")
            .bind(id)
            .fetch_one(&f.pool)
            .await
            .unwrap()
    );
    let reuse = f.post(&url).await;
    f.delete(&reuse).await;
    sqlx::query(
        "UPDATE file_asset_leases SET expires_at=now()-interval '1 second' WHERE asset_id=$1",
    )
    .bind(id)
    .execute(&f.pool)
    .await
    .unwrap();
    assert!(
        sqlx::query_scalar::<_, bool>(
            "SELECT gc_after>now()+interval '23 hours' FROM file_assets WHERE id=$1"
        )
        .bind(id)
        .fetch_one(&f.pool)
        .await
        .unwrap()
    );
    assert!(f.app.media.get(&f.actor, f.school, id).await.is_err());
    f.due(id).await;
    f.cleanup_until(id, "deleted").await;

    let (historic, url) = f.upload().await;
    let post = f.post(&url).await;
    let approved = approve_post(
        &f.pool,
        &f.actor,
        post["id"].as_str().unwrap().parse().unwrap(),
    )
    .await;
    f.delete(&approved).await;
    assert_eq!(
        f.refs(historic).await,
        1,
        "immutable snapshot must keep its reference"
    );
    f.due(historic).await;
    // Cleanup can skip while another integration test holds the database-wide
    // backup lock. Wait until it actually resets this protected file's schedule.
    let mut protected = false;
    for _ in 0..100 {
        f.app.media.0.cleanup().await.unwrap();
        protected = sqlx::query_scalar("SELECT gc_after IS NULL FROM file_assets WHERE id=$1")
            .bind(historic)
            .fetch_one(&f.pool)
            .await
            .unwrap();
        if protected {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert!(
        protected,
        "snapshot protection must clear the deletion schedule"
    );
    assert_eq!(f.state(historic).await, "ready");
    assert!(f.root.join(format!("{historic}.blob")).is_file());
    assert!(
        f.app.media.get(&f.actor, f.school, historic).await.is_err(),
        "snapshot protection grants no read access"
    );
    let mut snapshot = migration::export(&f.pool, &f.app.media.0.1).await.unwrap();
    assert_eq!(snapshot.schema_version, migration::SCHEMA_VERSION);
    let target_name = format!("forum_gc_restore_{}", Uuid::new_v4().simple());
    let target = isolated(&f.admin, &target_name).await;
    database::migrate(&target).await.unwrap();
    let target_root = f.root.join("restored");
    let target_files = Files::open(Config::local(target_root.clone())).unwrap();
    let current_tables = snapshot.tables.clone();
    let current_digest = snapshot.digest.clone();
    for old_version in [16, 17, 18, 20] {
        snapshot.schema_version = old_version;
        if old_version < migration::SCHEMA_VERSION {
            snapshot
                .tables
                .insert("operation_entry_reviews".to_owned(), Vec::new());
        }
        snapshot.digest =
            linjian_api::business::hash(&serde_json::to_string(&snapshot.tables).unwrap());
        let error = migration::import(&target, &snapshot, None, &target_files)
            .await
            .unwrap_err();
        assert!(
            matches!(error, linjian_api::business::Error::Invalid(message) if message.contains("格式 19"))
        );
        let empty: bool = sqlx::query_scalar("SELECT NOT EXISTS(SELECT 1 FROM accounts) AND NOT EXISTS(SELECT 1 FROM forum_outbox) AND NOT EXISTS(SELECT 1 FROM migration_runs)")
            .fetch_one(&target).await.unwrap();
        assert!(empty);
        for id in snapshot.files.keys() {
            assert!(!target_root.join(format!("{id}.blob")).exists());
        }
    }
    snapshot.schema_version = migration::SCHEMA_VERSION;
    for (table, field, extra, message) in [
        ("accounts", None, false, "快照表清单不匹配"),
        ("operation_entry_reviews", None, true, "快照表清单不匹配"),
        ("accounts", Some("username"), false, "快照列清单不匹配"),
        ("accounts", Some("wx_openid"), true, "快照列清单不匹配"),
    ] {
        snapshot.tables.clone_from(&current_tables);
        if let Some(field) = field {
            let row = snapshot.tables.get_mut(table).unwrap()[0]
                .as_object_mut()
                .unwrap();
            if extra {
                row.insert(field.to_owned(), Value::Null);
            } else {
                row.remove(field).unwrap();
            }
        } else if extra {
            snapshot.tables.insert(table.to_owned(), Vec::new());
        } else {
            snapshot.tables.remove(table).unwrap();
        }
        snapshot.digest =
            linjian_api::business::hash(&serde_json::to_string(&snapshot.tables).unwrap());
        assert!(matches!(
            migration::import(&target, &snapshot, None, &target_files).await,
            Err(linjian_api::business::Error::Invalid(error)) if error == message
        ));
    }
    snapshot.tables.clone_from(&current_tables);
    snapshot.tables.get_mut("file_assets").unwrap()[0]["width"] = json!(0);
    snapshot.digest =
        linjian_api::business::hash(&serde_json::to_string(&snapshot.tables).unwrap());
    assert!(matches!(
        migration::import(&target, &snapshot, None, &target_files).await,
        Err(linjian_api::business::Error::Database(error)) if error.contains("file_assets_width_check")
    ));
    let restored_accounts: i64 = sqlx::query_scalar("SELECT count(*) FROM accounts")
        .fetch_one(&target)
        .await
        .unwrap();
    assert_eq!(restored_accounts, 0);
    for id in snapshot.files.keys() {
        assert!(!target_root.join(format!("{id}.blob")).exists());
    }
    snapshot.tables = current_tables;
    snapshot.digest = current_digest;
    migration::import(&target, &snapshot, None, &target_files)
        .await
        .unwrap();
    let again = migration::export(&target, &target_files).await.unwrap();
    assert_eq!(snapshot.digest, again.digest);
    assert_eq!(snapshot.files, again.files);
    target.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "DROP SCHEMA {target_name} CASCADE"
    )))
    .execute(&f.admin)
    .await
    .unwrap();
    f.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn durable_retry_missing_file_and_backup_coordination() {
    let f = Fixture::new().await;
    let (id, _) = f.upload().await;
    f.due(id).await;
    let shared = FileLock::shared(&f.pool).await.unwrap();
    f.app.media.0.cleanup().await.unwrap();
    assert_eq!(f.state(id).await, "ready");
    shared.release().await.unwrap();
    let blob = f.root.join(format!("{id}.blob"));
    std::fs::remove_file(&blob).unwrap();
    std::fs::create_dir(&blob).unwrap(); // unlink fails: task must remain durable.
    f.cleanup_until(id, "pending_delete").await;
    assert!(
        f.app
            .media
            .0
            .lease(&f.actor, f.school, Uuid::new_v4(), vec![id])
            .await
            .is_err()
    );
    std::fs::remove_dir(&blob).unwrap();
    f.due(id).await;
    f.cleanup_until(id, "deleted").await; // absent file is idempotent success.
    let (id, _) = f.upload().await;
    f.due(id).await;
    let mut tx = f.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM file_assets WHERE id=$1 FOR UPDATE")
        .bind(id)
        .execute(&mut *tx)
        .await
        .unwrap();
    f.app.media.0.cleanup().await.unwrap(); // SKIP LOCKED cannot claim it.
    assert_eq!(f.state(id).await, "ready");
    sqlx::query("INSERT INTO file_asset_leases VALUES($1,$2,$3,now()+interval '1 day')")
        .bind(id)
        .bind(f.actor.id)
        .bind(Uuid::new_v4())
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    f.app.media.0.cleanup().await.unwrap();
    assert_eq!(f.state(id).await, "ready");
    assert!(blob.parent().unwrap().join(format!("{id}.blob")).is_file());
    // A cancelled/failed exporter closes its detached connection, releasing its lock.
    drop(FileLock::shared(&f.pool).await.unwrap());
    let mut acquired = false;
    for _ in 0..100 {
        if let Some(lock) = FileLock::try_exclusive(&f.pool).await.unwrap() {
            lock.release().await.unwrap();
            acquired = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert!(acquired);
    f.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn lease_waiting_on_last_release_cannot_revive_asset() {
    let f = Fixture::new().await;
    let (id, url) = f.upload().await;
    let post = f.post(&url).await;
    let mut tx = f.pool.begin().await.unwrap();
    let rollbacks: i64 = sqlx::query_scalar(
        "SELECT xact_rollback FROM pg_stat_database WHERE datname=current_database()",
    )
    .fetch_one(&f.pool)
    .await
    .unwrap();
    sqlx::query("SELECT id FROM file_assets WHERE id=$1 FOR UPDATE")
        .bind(id)
        .execute(&mut *tx)
        .await
        .unwrap();
    let media = f.app.media.clone();
    let actor = f.actor.clone();
    let school = f.school;
    let lease = tokio::spawn(async move {
        media
            .0
            .lease(&actor, school, Uuid::new_v4(), vec![id])
            .await
    });
    wait_for_lease_rollback(&f.pool, rollbacks).await;
    assert!(
        !lease.is_finished(),
        "busy lease must wait without retaining the school lock"
    );
    sqlx::query("UPDATE posts SET visibility='deleted' WHERE id=$1")
        .bind(post["id"].as_str().unwrap().parse::<Uuid>().unwrap())
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert!(
        matches!(
            lease.await.unwrap(),
            Err(linjian_api::business::Error::NotFound)
        ),
        "waiting renewal must recheck the committed release without a database error"
    );
    assert_eq!(f.refs(id).await, 0);
    assert_eq!(f.state(id).await, "ready");
    assert!(f.app.media.get(&f.actor, f.school, id).await.is_err());
    // If cleanup claims first, waiting renewals also fail after seeing pending_delete.
    let (pending, _) = f.upload().await;
    let mut tx = f.pool.begin().await.unwrap();
    sqlx::query("UPDATE file_assets SET state='pending_delete' WHERE id=$1")
        .bind(pending)
        .execute(&mut *tx)
        .await
        .unwrap();
    let media = f.app.media.clone();
    let actor = f.actor.clone();
    let lease = tokio::spawn(async move {
        media
            .0
            .lease(&actor, school, Uuid::new_v4(), vec![pending])
            .await
    });
    tx.commit().await.unwrap();
    assert!(matches!(
        lease.await.unwrap(),
        Err(linjian_api::business::Error::NotFound)
    ));
    f.cleanup_until(pending, "deleted").await;
    f.close().await;
}

async fn wait_for_lease_rollback(pool: &PgPool, before: i64) {
    tokio::time::timeout(std::time::Duration::from_secs(3), async {
        loop {
            let current: i64 = sqlx::query_scalar(
                "SELECT xact_rollback FROM pg_stat_database WHERE datname=current_database()",
            )
            .fetch_one(pool)
            .await
            .unwrap();
            if current > before {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("NOWAIT lease attempt must roll back before retrying");
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn lease_retry_rolls_back_partial_leases_and_bounds_busy_waits() {
    let fixture = Fixture::new().await;
    let (first, _) = fixture.upload().await;
    let (second, _) = fixture.upload().await;
    let mut tx = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM file_assets WHERE id=$1 FOR UPDATE")
        .bind(second)
        .execute(&mut *tx)
        .await
        .unwrap();
    let before: i64 = sqlx::query_scalar(
        "SELECT xact_rollback FROM pg_stat_database WHERE datname=current_database()",
    )
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    let media = fixture.app.media.clone();
    let actor = fixture.actor.clone();
    let school = fixture.school;
    let draft = Uuid::new_v4();
    let pending = tokio::spawn(async move {
        media
            .0
            .lease(&actor, school, draft, vec![second, first, first])
            .await
    });
    wait_for_lease_rollback(&fixture.pool, before).await;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM file_asset_leases WHERE draft_id=$1")
        .bind(draft)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(count, 0);
    tx.commit().await.unwrap();
    pending.await.unwrap().unwrap();
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM file_asset_leases WHERE draft_id=$1")
        .bind(draft)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(count, 2);
    let mut held = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM file_assets WHERE id=$1 FOR UPDATE")
        .bind(second)
        .execute(&mut *held)
        .await
        .unwrap();
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(6),
        fixture
            .app
            .media
            .0
            .lease(&fixture.actor, fixture.school, Uuid::new_v4(), vec![second]),
    )
    .await
    .unwrap();
    assert!(matches!(
        result,
        Err(linjian_api::business::Error::Unavailable)
    ));
    held.rollback().await.unwrap();
    fixture
        .app
        .media
        .0
        .lease(&fixture.actor, fixture.school, draft, vec![first, second])
        .await
        .unwrap();
    fixture.close().await;
}
