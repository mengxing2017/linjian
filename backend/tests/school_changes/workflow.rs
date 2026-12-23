use crate::{
    Body, PgPool, Request, StatusCode, Uuid, Value, bootstrap, database, isolated, json, to_bytes,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Actor, Error, SessionKind},
    miniapp_users::{domain::SchoolInput, south::adapter::postgres::Repository as Users},
    school_changes::{
        domain::{Decision, Submit, policy::Policy},
        south::adapter::postgres::Settings,
    },
    verifications::south::port::{
        ApplicationStore as VerificationStore, MaintenanceStore, QualificationStore,
    },
};
use std::io::Cursor;

#[path = "notification_read_all.rs"]
mod notification_read_all;

struct Fixture {
    admin: PgPool,
    pool: PgPool,
    schema: String,
    app: bootstrap::Application,
    reviewer: Actor,
    applicant: Actor,
    token: String,
    reviewer_token: String,
    schools: [Uuid; 3],
    root: std::path::PathBuf,
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn notification_reads_use_committed_snapshots_without_waiting_for_banning() {
    use std::time::Duration;
    let fixture = Fixture::new().await;
    let mut reader = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR SHARE")
        .bind(fixture.applicant.id)
        .execute(&mut *reader)
        .await
        .unwrap();
    sqlx::query("SELECT account_id FROM miniapp_users WHERE account_id=$1 FOR SHARE")
        .bind(fixture.applicant.id)
        .execute(&mut *reader)
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_secs(1), async {
        fixture
            .app
            .community
            .account_notifications
            .account_notification_summary(&fixture.applicant)
            .await
            .unwrap();
        fixture
            .app
            .community
            .account_notifications
            .account_notifications(&fixture.applicant, Default::default())
            .await
            .unwrap();
    })
    .await
    .expect("notification reads must not request exclusive identity locks");
    reader.rollback().await.unwrap();

    let mut writer = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
        .bind(fixture.applicant.id)
        .execute(&mut *writer)
        .await
        .unwrap();
    sqlx::query("UPDATE miniapp_users SET status='banned' WHERE account_id=$1")
        .bind(fixture.applicant.id)
        .execute(&mut *writer)
        .await
        .unwrap();
    tokio::time::timeout(
        Duration::from_secs(1),
        fixture
            .app
            .community
            .account_notifications
            .account_notification_summary(&fixture.applicant),
    )
    .await
    .expect("uncommitted ban must not block a snapshot reader")
    .unwrap();
    writer.commit().await.unwrap();
    assert!(matches!(
        fixture
            .app
            .community
            .account_notifications
            .account_notification_summary(&fixture.applicant)
            .await,
        Err(Error::MiniappBanned)
    ));
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn account_summary_matches_legacy_visibility_without_double_counting() {
    use sqlx::Row;
    let fixture = Fixture::new().await;
    let school = fixture.schools[0];
    let owner = fixture.applicant.id;
    let public = Uuid::new_v4();
    let hidden = Uuid::new_v4();
    let own = Uuid::new_v4();
    for (post, author) in [
        (public, fixture.reviewer.id),
        (hidden, fixture.reviewer.id),
        (own, owner),
    ] {
        sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content) VALUES('web',$1,$2,$3,'通知统计测试','正文')")
            .bind(post).bind(school).bind(author).execute(&fixture.pool).await.unwrap();
    }
    crate::approve_post(&fixture.pool, &fixture.reviewer, public).await;
    crate::approve_post(&fixture.pool, &fixture.reviewer, hidden).await;
    sqlx::query("UPDATE posts SET visibility='hidden' WHERE id=$1")
        .bind(hidden)
        .execute(&fixture.pool)
        .await
        .unwrap();
    // Entity IDs may coincide across tables: a matching post and comment still count once.
    let own_pending = Uuid::new_v4();
    let foreign_pending = Uuid::new_v4();
    let deleted = Uuid::new_v4();
    let hidden_parent = Uuid::new_v4();
    for (comment, post, author, status, removed) in [
        (public, public, fixture.reviewer.id, "approved", false),
        (own_pending, public, owner, "pending", false),
        (
            foreign_pending,
            public,
            fixture.reviewer.id,
            "pending",
            false,
        ),
        (deleted, public, fixture.reviewer.id, "approved", true),
        (
            hidden_parent,
            hidden,
            fixture.reviewer.id,
            "approved",
            false,
        ),
    ] {
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status,deleted) VALUES($1,$2,$3,$4,'测试评论',$5,$6)")
            .bind(comment).bind(school).bind(post).bind(author).bind(status).bind(removed).execute(&fixture.pool).await.unwrap();
    }
    for (scope, account, kind, object, read) in [
        (school, owner, "follow", None, false),
        (school, owner, "like", Some(hidden), false),
        (school, owner, "comment", Some(public), false),
        (school, owner, "comment", Some(own_pending), false),
        (school, owner, "comment", Some(foreign_pending), false),
        (school, owner, "comment", Some(deleted), false),
        (school, owner, "comment", Some(hidden_parent), false),
        (school, owner, "moderation", Some(hidden), false),
        (school, owner, "moderation", Some(own), false),
        (school, owner, "moderation", Some(public), true),
        (fixture.schools[1], owner, "follow", None, false),
        (school, fixture.reviewer.id, "follow", None, false),
    ] {
        sqlx::query("INSERT INTO notifications(id,school_id,account_id,kind,object_id,read_at) VALUES($1,$2,$3,$4,$5,CASE WHEN $6 THEN now() ELSE NULL END)")
            .bind(Uuid::new_v4()).bind(scope).bind(account).bind(kind).bind(object).bind(read).execute(&fixture.pool).await.unwrap();
    }
    let request = Uuid::new_v4();
    let payload = json!({"version":1,"request_id":request,"status":"approved","reason_code":"verified_target_school","to_school_id":school,"to_school_name":"测试学校","closed_at":"2026-12-03T00:00:00Z"});
    sqlx::query("INSERT INTO notifications(id,account_id,scope,kind,object_id,payload) VALUES($1,$2,'account','school_change_result',$3,$4)")
        .bind(Uuid::new_v4()).bind(owner).bind(request).bind(payload).execute(&fixture.pool).await.unwrap();
    let visibility = format!(
        "n.account_id=$2 AND ((n.scope='account' AND n.kind='school_change_result') OR (n.scope='school' AND ({}) AND EXISTS(SELECT 1 FROM schools s JOIN school_memberships m ON m.school_id=s.id WHERE s.id=$1 AND s.active AND m.account_id=$2 AND m.role<>'revoked')))",
        include_str!("../../src/community/south/adapter/postgres/notification_visibility.sql")
    );
    let original = format!(
        "SELECT count(*) AS total,count(*) FILTER(WHERE n.kind='comment') AS comment,count(*) FILTER(WHERE n.kind='like') AS likes,count(*) FILTER(WHERE n.kind='follow') AS follow,count(*) FILTER(WHERE n.kind IN ('moderation','school_change_result')) AS system FROM notifications n WHERE ({visibility}) AND n.read_at IS NULL"
    );
    for stage in 0..3 {
        if stage == 1 {
            sqlx::query("UPDATE posts SET visibility='hidden' WHERE id=$1")
                .bind(public)
                .execute(&fixture.pool)
                .await
                .unwrap();
        } else if stage == 2 {
            sqlx::query("UPDATE schools SET active=false WHERE id=$1")
                .bind(school)
                .execute(&fixture.pool)
                .await
                .unwrap();
        }
        let expected = sqlx::query(sqlx::AssertSqlSafe(original.as_str()))
            .bind(school)
            .bind(owner)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
        let actual = fixture
            .app
            .community
            .account_notifications
            .account_notification_summary(&fixture.applicant)
            .await
            .unwrap();
        assert_eq!(
            [
                actual.unread_count,
                actual.comment,
                actual.like,
                actual.follow,
                actual.system
            ],
            [
                expected.get::<i64, _>("total"),
                expected.get("comment"),
                expected.get("likes"),
                expected.get("follow"),
                expected.get("system")
            ]
        );
        if stage == 0 {
            assert_eq!(actual.unread_count, 6);
        }
        if stage == 2 {
            assert_eq!(actual.unread_count, 1);
        }
    }
    fixture.close().await;
}
impl Fixture {
    async fn new() -> Self {
        let admin = PgPool::connect(
            &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
        )
        .await
        .unwrap();
        let schema = format!("school_changes_{}", Uuid::new_v4().simple());
        let pool = isolated(&admin, &schema).await;
        database::migrate(&pool).await.unwrap();
        let root = std::env::temp_dir().join(format!("linjian-private-test-{}", Uuid::new_v4()));
        let mut options = bootstrap::Options::local();
        options.school_changes = Settings::new(
            Policy {
                version: "test-v1".into(),
                notice: "仅使用虚构测试材料；用于目标学校学生关系审核，按测试期限清理".into(),
                review_guidance: "核验目标学校、本人关系、材料有效性".into(),
                private_root: root.clone(),
                digest_key: "only-a-synthetic-test-key-not-a-production-secret".into(),
                student_number_required: false,
                restore_revoked_member: false,
                max_file_bytes: 1024 * 1024,
                max_total_bytes: 3 * 1024 * 1024,
                max_pixels: 1_000_000,
                max_documents: 3,
                max_unbound_documents: 10,
                min_submission_seconds: 1,
                temporary_seconds: 3600,
                review_working_days: 3,
                review_holidays: vec![],
                review_workdays: vec![],
                document_retention_seconds: 3600,
                personal_retention_seconds: 3600,
                audit_retention_seconds: 86400,
                cleanup_interval_seconds: 60,
            },
            &options.files,
        )
        .unwrap();
        let app = bootstrap::build_application(pool.clone(), options);
        let root_id = app
            .managed_accounts
            .bootstrap("reviewer", "平台审核员", "test-password-at-least-12", true)
            .await
            .unwrap();
        let (reviewer_token, reviewer) = IdentityRepository(app.pool.clone())
            .session(
                root_id,
                SessionKind::AdminBrowser,
                Some("http://localhost:5173"),
            )
            .await
            .unwrap();
        let mut schools = [Uuid::nil(); 3];
        for (index, name) in ["原学校", "目标学校", "其他授权学校"].iter().enumerate()
        {
            schools[index] = app
                .schools
                .create(&reviewer, name, 23.1, 113.3, ["广东省", "广州市", "天河区"])
                .await
                .unwrap()["id"]
                .as_str()
                .unwrap()
                .parse()
                .unwrap();
        }
        let owner = linjian_api::miniapp_users::north::local::register(
            &Users(pool.clone()),
            "test-app",
            "test-student",
        )
        .await
        .unwrap();
        let (token, applicant) = IdentityRepository(app.pool.clone())
            .session(owner, SessionKind::Miniapp, None)
            .await
            .unwrap();
        app.school_member_binding
            .bind(&applicant, schools[0])
            .await
            .unwrap();
        let applicant = IdentityRepository(app.pool.clone())
            .authenticate(&token, SessionKind::Miniapp)
            .await
            .unwrap();
        Self {
            admin,
            pool,
            schema,
            app,
            reviewer,
            applicant,
            token,
            reviewer_token,
            schools,
            root,
        }
    }
    async fn document(&self) -> Uuid {
        let mut bytes = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(3, 2)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        self.app
            .school_changes
            .upload(&self.applicant, bytes.into_inner())
            .await
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap()
    }
    async fn input(&self) -> Submit {
        Submit {
            to_school_id: self.schools[1],
            student_relationship:
                linjian_api::school_changes::domain::StudentRelationship::NewStudent,
            declared_student_name: "测试申请人".into(),
            declared_student_number: None,
            reason: "升学进入目标学校".into(),
            document_ids: vec![self.document().await],
            consent_version: "test-v1".into(),
            submission_key: Uuid::new_v4(),
        }
    }
    async fn request(&self) -> Value {
        self.app
            .school_changes
            .submit(&self.applicant, self.input().await)
            .await
            .unwrap()
    }
    async fn revision(&self) -> i64 {
        sqlx::query_scalar("SELECT revision FROM miniapp_users WHERE account_id=$1")
            .bind(self.applicant.id)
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
        std::fs::remove_dir_all(self.root).unwrap();
    }
}
fn id(value: &Value) -> Uuid {
    value["id"].as_str().unwrap().parse().unwrap()
}

#[tokio::test]
#[ignore = "requires an isolated LINJIAN_TEST_DATABASE_URL and verification test keys"]
async fn verification_timeout_closes_preview_and_purges_from_the_deadline() {
    use linjian_api::verifications::domain::{Decision, DecisionScope, Submission};
    use tower::ServiceExt;

    let fixture = Fixture::new().await;
    let repository = linjian_api::verifications::south::adapter::postgres::Repository::new(
        fixture.pool.clone(),
        fixture.app.options.files.clone(),
        fixture.app.options.school_changes.policy.as_ref().clone(),
    );
    let school = fixture.schools[0];
    let mut image = Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(4, 4)
        .write_to(&mut image, image::ImageFormat::Png)
        .unwrap();
    let material = id(&repository
        .upload(&fixture.applicant, school, "student", image.into_inner())
        .await
        .unwrap());
    let application = id(&repository
        .submit(
            &fixture.applicant,
            school,
            Submission {
                id: Uuid::new_v4(),
                kind: "student".into(),
                materials: vec![material],
                student_number: Some("0007".into()),
                business: None,
            },
        )
        .await
        .unwrap());
    let router = linjian_api::http::app_router(fixture.app.clone());
    let preview = || {
        router.clone().oneshot(
            Request::builder()
                .uri(format!("/api/v1/miniapp/verification-materials/{material}"))
                .header("authorization", format!("Bearer {}", fixture.token))
                .body(Body::empty())
                .unwrap(),
        )
    };
    let response = preview().await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["cache-control"], "private, no-store");
    assert_eq!(response.headers()["content-type"], "image/png");
    sqlx::query(
        "UPDATE verification_applications SET deadline=now()-interval '73 hours' WHERE id=$1",
    )
    .bind(application)
    .execute(&fixture.pool)
    .await
    .unwrap();
    let owner = (fixture.applicant.id, school);
    let expired = repository.detail(application, Some(owner)).await.unwrap();
    assert_eq!(expired["status"], "rejected");
    assert_eq!(expired["materials"], json!([]));
    assert_eq!(preview().await.unwrap().status(), StatusCode::NOT_FOUND);
    assert!(matches!(
        repository
            .decide(
                &fixture.reviewer,
                application,
                Decision {
                    revision: 1,
                    decision: "approved".into(),
                    reason: None,
                },
                DecisionScope::Platform
            )
            .await,
        Err(Error::Conflict)
    ));
    repository.cleanup().await.unwrap();
    repository.cleanup().await.unwrap();
    let result: (bool, bool, i64, bool) = sqlx::query_as(
        "SELECT closed_at=deadline,number_cipher IS NULL,
        (SELECT count(*) FROM notifications WHERE kind='verification_result' AND object_id=$1),
        NOT EXISTS(SELECT 1 FROM verification_materials WHERE application_id=$1)
        FROM verification_applications WHERE id=$1",
    )
    .bind(application)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(result, (true, true, 1, true));
    assert_eq!(preview().await.unwrap().status(), StatusCode::NOT_FOUND);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn verification_merchant_approval_cancellation_and_purge() {
    use linjian_api::verifications::domain::{Business, Decision, DecisionScope, Submission};
    let fixture = Fixture::new().await;
    let repository = linjian_api::verifications::south::adapter::postgres::Repository::new(
        fixture.pool.clone(),
        fixture.app.options.files.clone(),
        fixture.app.options.school_changes.policy.as_ref().clone(),
    );
    let school = fixture.applicant.bound_school_id.unwrap();
    let owner = (fixture.applicant.id, school);
    let mut materials = Vec::new();
    for (index, purpose) in ["license", "portrait", "emblem"].into_iter().enumerate() {
        let mut image = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(4 + index as u32, 4)
            .write_to(&mut image, image::ImageFormat::Png)
            .unwrap();
        let material = repository
            .upload(&fixture.applicant, school, purpose, image.into_inner())
            .await
            .unwrap();
        materials.push(id(&material));
    }
    let material = materials[0];
    assert!(repository.preview(material, Some(owner)).await.is_ok());
    assert!(
        repository
            .preview(material, Some((owner.0, fixture.schools[2])))
            .await
            .is_err()
    );
    let application = repository
        .submit(
            &fixture.applicant,
            school,
            Submission {
                id: Uuid::new_v4(),
                kind: "merchant".into(),
                materials,
                student_number: None,
                business: Some(Business {
                    subject: "individual".into(),
                    name: "测试商户".into(),
                    tax_number: "TEST-001".into(),
                    address: "测试地址".into(),
                    scope: "测试范围".into(),
                }),
            },
        )
        .await
        .unwrap();
    let application = id(&application);
    assert!(repository.preview(material, None).await.is_ok());
    repository
        .decide(
            &fixture.reviewer,
            application,
            Decision {
                revision: 1,
                decision: "approved".into(),
                reason: None,
            },
            DecisionScope::Platform,
        )
        .await
        .unwrap();
    assert_eq!(
        repository
            .qualifications(&fixture.applicant, school)
            .await
            .unwrap()
            .len(),
        1
    );
    let badges: Value = sqlx::query_scalar("SELECT linjian_verification_badges($1,$2)")
        .bind(owner.0)
        .bind(school)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(badges, json!(["merchant"]));
    assert!(repository.preview(material, None).await.is_err());
    let notices = fixture
        .app
        .community
        .account_notifications
        .account_notifications(
            &fixture.applicant,
            linjian_api::community::domain::account_notifications::AccountNotificationQuery {
                verification_results: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(
        notices
            .iter()
            .any(|notice| notice["kind"] == "verification_result")
    );
    repository
        .remove(&fixture.applicant, application, Some(school), None)
        .await
        .unwrap();
    assert!(
        repository
            .qualifications(&fixture.applicant, school)
            .await
            .unwrap()
            .is_empty()
    );
    assert!(repository.detail(application, Some(owner)).await.unwrap()["business"].is_null());
    sqlx::query("UPDATE verification_materials SET delete_at=now()-interval '1 second' WHERE application_id=$1")
        .bind(application).execute(&fixture.pool).await.unwrap();
    repository.cleanup().await.unwrap();
    let remaining: i64 =
        sqlx::query_scalar("SELECT count(*) FROM verification_materials WHERE application_id=$1")
            .bind(application)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(remaining, 0);
    fixture.close().await;
}
fn decision(revision: i64) -> Decision {
    Decision {
        revision,
        reason: "已核验与目标学校的学生关系".into(),
    }
}

#[tokio::test]
#[ignore = "requires an isolated LINJIAN_TEST_DATABASE_URL and verification test keys"]
async fn verification_student_number_ownership_and_expired_renewal() {
    use linjian_api::verifications::domain::{Decision, DecisionScope, Submission};
    let fixture = Fixture::new().await;
    let school = fixture.schools[0];
    let repository = linjian_api::verifications::south::adapter::postgres::Repository::new(
        fixture.pool.clone(),
        fixture.app.options.files.clone(),
        fixture.app.options.school_changes.policy.as_ref().clone(),
    );
    let other = linjian_api::miniapp_users::north::local::register(
        &Users(fixture.pool.clone()),
        "test-app",
        "second-student",
    )
    .await
    .unwrap();
    let (token, other) = IdentityRepository(fixture.app.pool.clone())
        .session(other, SessionKind::Miniapp, None)
        .await
        .unwrap();
    fixture
        .app
        .school_member_binding
        .bind(&other, school)
        .await
        .unwrap();
    let other = IdentityRepository(fixture.app.pool.clone())
        .authenticate(&token, SessionKind::Miniapp)
        .await
        .unwrap();
    let submit = async |actor: &Actor| {
        let mut image = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(4, 4)
            .write_to(&mut image, image::ImageFormat::Png)
            .unwrap();
        let material = repository
            .upload(actor, school, "student", image.into_inner())
            .await
            .unwrap();
        repository
            .submit(
                actor,
                school,
                Submission {
                    id: Uuid::new_v4(),
                    kind: "student".into(),
                    materials: vec![id(&material)],
                    student_number: Some(" 001239 ".into()),
                    business: None,
                },
            )
            .await
    };
    let application = submit(&fixture.applicant).await.unwrap();
    assert!(application.get("student_number").is_none());
    let material = id(&application["materials"][0]);
    let application = id(&application);
    assert_eq!(
        repository
            .student_number(&fixture.reviewer, application)
            .await
            .unwrap()["student_number"],
        "001239"
    );
    assert_eq!(
        repository
            .school_student_number(&fixture.reviewer, school, application)
            .await
            .unwrap()["student_number"],
        "001239"
    );
    assert!(
        repository
            .school_preview(&fixture.reviewer, school, application, material)
            .await
            .unwrap()
            .starts_with(b"\x89PNG\r\n\x1a\n")
    );
    assert!(
        repository
            .student_number(&fixture.applicant, application)
            .await
            .is_err()
    );
    repository
        .decide(
            &fixture.reviewer,
            application,
            Decision {
                revision: 1,
                decision: "approved".into(),
                reason: None,
            },
            DecisionScope::School(school),
        )
        .await
        .unwrap();
    assert!(matches!(
        repository
            .school_student_number(&fixture.reviewer, school, application)
            .await,
        Err(Error::NotFound)
    ));
    let audit: Vec<String> = sqlx::query_scalar("SELECT action FROM verification_audit WHERE application_id=$1 AND action LIKE 'school_%' ORDER BY id")
        .bind(application).fetch_all(&fixture.pool).await.unwrap();
    assert_eq!(
        audit,
        [
            "school_student_number_viewed",
            "school_material_viewed",
            "school_approved"
        ]
    );
    assert!(matches!(submit(&other).await, Err(Error::Invalid(_))));
    sqlx::query(
        "UPDATE verification_qualifications SET expires_at=now()-interval '1 second' WHERE id=$1",
    )
    .bind(application)
    .execute(&fixture.pool)
    .await
    .unwrap();
    assert!(submit(&other).await.is_err());
    let renewal = id(&submit(&fixture.applicant).await.unwrap());
    repository
        .decide(
            &fixture.reviewer,
            renewal,
            Decision {
                revision: 1,
                decision: "approved".into(),
                reason: None,
            },
            DecisionScope::Platform,
        )
        .await
        .unwrap();
    repository
        .remove(&fixture.reviewer, renewal, None, Some("测试撤销"))
        .await
        .unwrap();
    assert!(
        repository
            .student_number(&fixture.reviewer, renewal)
            .await
            .is_err()
    );
    assert!(submit(&other).await.is_ok());
    fixture.close().await;
}

async fn make_overdue(fixture: &Fixture, request: Uuid) -> chrono::DateTime<chrono::Utc> {
    sqlx::query_scalar("UPDATE miniapp_school_change_requests SET review_due_at=clock_timestamp()-interval '1 second',submitted_at=clock_timestamp()-interval '10 days' WHERE id=$1 RETURNING review_due_at")
        .bind(request).fetch_one(&fixture.pool).await.unwrap()
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn default_settings_accept_review_and_delete_materials_using_existing_storage() {
    let fixture = Fixture::new().await;
    let mut repository = fixture.app.school_changes.0.clone();
    repository.settings = Settings::defaults(&fixture.app.options.files).unwrap();
    let path = repository.settings.policy.private_root.clone();
    let service = linjian_api::school_changes::north::local::Service(repository);
    let policy = service.policy(&fixture.applicant).unwrap();
    assert_eq!(policy["enabled"], true);
    assert_eq!(policy["review_working_days"], 3);
    let mut input = fixture.input().await;
    let bytes = fixture
        .app
        .school_changes
        .document(&fixture.applicant, input.document_ids[0], None)
        .await
        .unwrap();
    let uploaded = service.upload(&fixture.applicant, bytes).await.unwrap();
    let document = id(&uploaded);
    input.document_ids = vec![document];
    input.consent_version = policy["version"].as_str().unwrap().into();
    let request = service
        .submit(&fixture.applicant, input.clone())
        .await
        .unwrap();
    let mut restarted = fixture.app.school_changes.0.clone();
    restarted.settings = Settings::defaults(&fixture.app.options.files).unwrap();
    let restarted = linjian_api::school_changes::north::local::Service(restarted);
    assert_eq!(
        id(&restarted.submit(&fixture.applicant, input).await.unwrap()),
        id(&request)
    );
    let approved = restarted
        .review(&fixture.reviewer, id(&request), decision(1), true)
        .await
        .unwrap();
    assert_eq!(approved["status"], "approved");
    assert_eq!(approved["documents"][0]["available"], false);
    assert!(!path.join(format!("{document}.blob")).exists());
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn overdue_requests_are_rejected_once_without_a_human_reviewer() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    let deadline = make_overdue(&fixture, id(&request)).await;
    let service = fixture.app.school_changes.clone();
    service.cleanup().await.unwrap();
    service.cleanup().await.unwrap();
    let result = fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(result["status"], "rejected");
    assert_eq!(result["result_reason_code"], "review_timeout");
    assert_eq!(result["reviewed_by"], Value::Null);
    assert_eq!(result["reviewed_at"], Value::Null);
    assert_eq!(result["revision"], 2);
    assert_eq!(result["documents"][0]["available"], true);
    let closed: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT closed_at FROM miniapp_school_change_requests WHERE id=$1")
            .bind(id(&request))
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(closed, deadline);
    let purge: chrono::DateTime<chrono::Utc> = sqlx::query_scalar(
        "SELECT purge_after FROM miniapp_school_change_documents WHERE request_id=$1",
    )
    .bind(id(&request))
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(purge, deadline + chrono::Duration::seconds(3600));
    let events: i64 = sqlx::query_scalar("SELECT count(*) FROM miniapp_school_change_events WHERE request_id=$1 AND action='rejected' AND actor_id IS NULL AND reason_code='review_timeout'").bind(id(&request)).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(events, 1);
    let bound: Uuid = sqlx::query_scalar("SELECT bound_school_id FROM accounts WHERE id=$1")
        .bind(fixture.applicant.id)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(bound, fixture.schools[0]);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn overdue_approval_racing_cleanup_cannot_change_school_or_create_two_results() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    make_overdue(&fixture, id(&request)).await;
    let request_id = id(&request);
    let (review, cleanup) = tokio::join!(
        fixture
            .app
            .school_changes
            .review(&fixture.reviewer, request_id, decision(1), true),
        fixture.app.school_changes.cleanup()
    );
    assert!(review.is_err());
    cleanup.unwrap();
    let result = fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(result["status"], "rejected");
    assert_eq!(result["result_reason_code"], "review_timeout");
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM miniapp_school_change_events WHERE request_id=$1 AND action IN ('approved','rejected','cancelled')").bind(request_id).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(count, 1);
    let bound: Uuid = sqlx::query_scalar("SELECT bound_school_id FROM accounts WHERE id=$1")
        .bind(fixture.applicant.id)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(bound, fixture.schools[0]);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn reading_an_overdue_result_projects_without_writes_and_allows_a_new_enrolled_application() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    make_overdue(&fixture, id(&request)).await;
    let result = fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(result["result_reason_code"], "review_timeout");
    assert_eq!(result["status"], "rejected");
    assert_eq!(result["revision"], 2);
    assert_eq!(result["reviewed_at"], Value::Null);
    let detail = fixture
        .app
        .school_changes
        .detail(&fixture.applicant, id(&request), false)
        .await
        .unwrap();
    assert_eq!(detail["status"], "rejected");
    let stored: (String, i64) =
        sqlx::query_as("SELECT status,revision FROM miniapp_school_change_requests WHERE id=$1")
            .bind(id(&request))
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(stored, ("pending".into(), 1));
    let notices: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notifications WHERE account_id=$1 AND kind='school_change_result'",
    )
    .bind(fixture.applicant.id)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(notices, 0, "GET must not materialize timeout notifications");
    fixture.app.school_changes.cleanup().await.unwrap();
    let stored: (String, i64) =
        sqlx::query_as("SELECT status,revision FROM miniapp_school_change_requests WHERE id=$1")
            .bind(id(&request))
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(stored, ("rejected".into(), 2));
    let materialized = fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(materialized["reviewed_at"], Value::Null);
    for field in ["status", "revision", "closed_at", "reviewed_at"] {
        assert_eq!(
            materialized[field], result[field],
            "timeout {field} must remain stable after cleanup"
        );
    }

    let notices: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notifications WHERE account_id=$1 AND kind='school_change_result'",
    )
    .bind(fixture.applicant.id)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(
        notices, 1,
        "background cleanup must materialize the result exactly once"
    );
    let mut input = fixture.input().await;
    input.student_relationship = linjian_api::school_changes::domain::StudentRelationship::Enrolled;
    let next = fixture
        .app
        .school_changes
        .submit(&fixture.applicant, input)
        .await
        .unwrap();
    assert_ne!(next["id"], result["id"]);
    assert_eq!(next["student_relationship"], "enrolled");
    sqlx::query("UPDATE miniapp_school_change_requests SET student_relationship=NULL WHERE id=$1")
        .bind(id(&next))
        .execute(&fixture.pool)
        .await
        .unwrap();
    let failure = fixture
        .app
        .school_changes
        .review(&fixture.reviewer, id(&next), decision(1), true)
        .await;
    assert!(matches!(
        failure,
        Err(Error::Policy("school_change_relationship_required"))
    ));
    fixture
        .app
        .school_changes
        .cancel(&fixture.applicant, id(&next), 1)
        .await
        .unwrap();
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn withdrawal_after_deadline_persists_automatic_rejection_before_returning_conflict() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    make_overdue(&fixture, id(&request)).await;
    let result = fixture
        .app
        .school_changes
        .cancel(&fixture.applicant, id(&request), 1)
        .await;
    assert!(matches!(
        result,
        Err(Error::Policy("school_change_review_timeout"))
    ));
    let result = fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(result["status"], "rejected");
    assert_eq!(result["revision"], 2);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn overdue_material_reads_enforce_terminal_retention_without_waiting_for_the_worker() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    let document = request["documents"][0]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    sqlx::query("UPDATE miniapp_school_change_requests SET review_due_at=clock_timestamp()-interval '2 hours' WHERE id=$1").bind(id(&request)).execute(&fixture.pool).await.unwrap();
    assert!(
        fixture
            .app
            .school_changes
            .document(&fixture.applicant, document, None)
            .await
            .is_err()
    );
    let result = fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(result["result_reason_code"], "review_timeout");
    assert_eq!(result["documents"][0]["available"], false);
    assert_eq!(result["personal_data_purged"], true);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn submission_is_idempotent_account_scoped_and_matches_contract() {
    let fixture = Fixture::new().await;
    assert!(
        fixture
            .app
            .school_changes
            .current(&fixture.applicant)
            .await
            .unwrap()
            .is_none()
    );
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(fixture.schools[0])
        .execute(&fixture.pool)
        .await
        .unwrap();
    let input = fixture.input().await;
    let result = fixture
        .app
        .school_changes
        .submit(&fixture.applicant, input.clone())
        .await
        .unwrap();
    let retried = fixture
        .app
        .school_changes
        .submit(&fixture.applicant, input.clone())
        .await
        .unwrap();
    assert_eq!(result["id"], retried["id"]);
    sqlx::query("UPDATE miniapp_school_change_events SET purge_after=now()-interval '1 second' WHERE request_id=$1 AND action='uploaded'")
        .bind(id(&result)).execute(&fixture.pool).await.unwrap();
    fixture.app.school_changes.cleanup().await.unwrap();
    let uploads: i64 = sqlx::query_scalar("SELECT count(*) FROM miniapp_school_change_events WHERE request_id=$1 AND action='uploaded'")
        .bind(id(&result)).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(uploads, 1);
    let fixture_document: Value = serde_json::from_str(include_str!(
        "../../../api-contract/fixtures/school-change-pending.json"
    ))
    .unwrap();
    let mut keys: Vec<_> = result
        .as_object()
        .unwrap()
        .keys()
        .filter(|key| *key != "id")
        .collect();
    let mut expected: Vec<_> = fixture_document["data"]["attributes"]
        .as_object()
        .unwrap()
        .keys()
        .collect();
    keys.sort();
    expected.sort();
    assert_eq!(keys, expected);
    let mut edited = input.clone();
    edited.reason = "另一个原因".into();
    assert!(matches!(
        fixture
            .app
            .school_changes
            .submit(&fixture.applicant, edited)
            .await,
        Err(Error::Policy("school_change_idempotency_conflict"))
    ));
    let mut another = input;
    another.submission_key = Uuid::new_v4();
    assert!(matches!(
        fixture
            .app
            .school_changes
            .submit(&fixture.applicant, another)
            .await,
        Err(Error::Policy("school_change_pending"))
    ));
    let document = result["documents"][0]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!(
        !fixture
            .app
            .school_changes
            .document(&fixture.applicant, document, None)
            .await
            .unwrap()
            .is_empty()
    );
    let mut operator = fixture.reviewer.clone();
    operator.platform_admin = false;
    assert!(
        fixture
            .app
            .school_changes
            .detail(&operator, id(&result), true)
            .await
            .is_err()
    );
    assert!(
        fixture
            .app
            .school_changes
            .document(&operator, document, Some(id(&result)))
            .await
            .is_err()
    );
    let list = fixture
        .app
        .school_changes
        .list(&fixture.reviewer, &Default::default())
        .await
        .unwrap();
    assert!(list[0].get("declared_student_name").is_none());
    assert!(list[0].get("documents").is_none());
    let events: String = sqlx::query_scalar("SELECT coalesce(string_agg(row_to_json(e)::text,''),'') FROM miniapp_school_change_events e").fetch_one(&fixture.pool).await.unwrap();
    assert!(!events.contains("测试申请人"));
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn approval_switches_atomically_revokes_sessions_and_keeps_other_grants() {
    let fixture = Fixture::new().await;
    sqlx::query("INSERT INTO school_memberships(school_id,account_id,role) VALUES($1,$2,'member')")
        .bind(fixture.schools[2])
        .bind(fixture.applicant.id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let request = fixture.request().await;
    let before = fixture.revision().await;
    let approved = fixture
        .app
        .school_changes
        .review(&fixture.reviewer, id(&request), decision(1), true)
        .await
        .unwrap();
    assert_eq!(approved["status"], "approved");
    let documents = approved["documents"].as_array().unwrap();
    assert!(!documents.is_empty());
    for document in documents {
        assert_eq!(document["available"], false);
        let document_id = id(document);
        assert!(!fixture.root.join(format!("{document_id}.blob")).exists());
        let deleted: bool = sqlx::query_scalar("SELECT state='deleted' AND deleted_at IS NOT NULL AND sha256='' AND purge_after<=(SELECT closed_at FROM miniapp_school_change_requests WHERE id=$2) FROM miniapp_school_change_documents WHERE id=$1")
            .bind(document_id).bind(id(&request)).fetch_one(&fixture.pool).await.unwrap();
        assert!(deleted);
        assert!(matches!(
            fixture
                .app
                .school_changes
                .document(&fixture.reviewer, document_id, Some(id(&request)))
                .await,
            Err(Error::Policy("school_change_document_unavailable"))
        ));
    }
    assert_eq!(fixture.revision().await, before + 1);
    assert!(
        IdentityRepository(fixture.app.pool.clone())
            .authenticate(&fixture.token, SessionKind::Miniapp)
            .await
            .is_err()
    );
    let (_, renewed) = IdentityRepository(fixture.app.pool.clone())
        .session(fixture.applicant.id, SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert_eq!(renewed.bound_school_id, Some(fixture.schools[1]));
    assert!(
        renewed
            .grants
            .iter()
            .any(|grant| grant.school_id == fixture.schools[2])
    );
    assert!(
        !renewed
            .grants
            .iter()
            .any(|grant| grant.school_id == fixture.schools[0])
    );
    assert_eq!(
        fixture
            .app
            .school_changes
            .current(&renewed)
            .await
            .unwrap()
            .unwrap()["status"],
        "approved"
    );
    assert!(
        fixture
            .app
            .school_changes
            .review(&fixture.reviewer, id(&request), decision(1), true)
            .await
            .is_err()
    );
    assert!(
        fixture
            .app
            .school_changes
            .cancel(&renewed, id(&request), 1)
            .await
            .is_err()
    );
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(outbox, 0);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn correction_invalidates_old_requests_even_after_returning_to_source() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    for target in [fixture.schools[2], fixture.schools[0]] {
        Users(fixture.pool.clone())
            .school(
                &fixture.reviewer,
                fixture.applicant.id,
                SchoolInput {
                    school_id: target,
                    reason: "纠正错误归属".into(),
                    revision: fixture.revision().await,
                },
            )
            .await
            .unwrap();
    }
    let result = fixture
        .app
        .school_changes
        .detail(&fixture.reviewer, id(&request), true)
        .await
        .unwrap();
    assert_eq!(result["status"], "invalidated");
    let notices: Vec<Value> = sqlx::query_scalar(
        "SELECT payload FROM notifications WHERE account_id=$1 AND scope='account'",
    )
    .bind(fixture.applicant.id)
    .fetch_all(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(notices.len(), 1);
    assert_eq!(notices[0]["status"], "invalidated");
    assert_eq!(result["reviewed_by"], Value::Null);
    assert!(
        fixture
            .app
            .school_changes
            .review(&fixture.reviewer, id(&request), decision(1), true)
            .await
            .is_err()
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn failed_approval_rolls_back_result_membership_and_session_revocation() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("ALTER TABLE accounts ADD CONSTRAINT reject_test_target CHECK(bound_school_id IS DISTINCT FROM '{}')", fixture.schools[1]))).execute(&fixture.pool).await.unwrap();
    let revision = fixture.revision().await;
    assert!(
        fixture
            .app
            .school_changes
            .review(&fixture.reviewer, id(&request), decision(1), true)
            .await
            .is_err()
    );
    assert_eq!(fixture.revision().await, revision);
    assert_eq!(
        fixture
            .app
            .school_changes
            .current(&fixture.applicant)
            .await
            .unwrap()
            .unwrap()["status"],
        "pending"
    );
    assert!(
        IdentityRepository(fixture.app.pool.clone())
            .authenticate(&fixture.token, SessionKind::Miniapp)
            .await
            .is_ok()
    );
    let active: bool = sqlx::query_scalar(
        "SELECT role='member' FROM school_memberships WHERE account_id=$1 AND school_id=$2",
    )
    .bind(fixture.applicant.id)
    .bind(fixture.schools[0])
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert!(active);
    let document_id = id(&request["documents"][0]);
    assert!(fixture.root.join(format!("{document_id}.blob")).exists());
    assert!(
        fixture
            .app
            .school_changes
            .document(&fixture.applicant, document_id, None)
            .await
            .is_ok()
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn revoked_targets_role_conflicts_and_stopped_schools_cannot_be_approved() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    for role in ["revoked", "admin", "operator"] {
        sqlx::query("INSERT INTO school_memberships(school_id,account_id,role) VALUES($1,$2,$3) ON CONFLICT(school_id,account_id) DO UPDATE SET role=EXCLUDED.role").bind(fixture.schools[1]).bind(fixture.applicant.id).bind(role).execute(&fixture.pool).await.unwrap();
        let result = fixture
            .app
            .school_changes
            .review(&fixture.reviewer, id(&request), decision(1), true)
            .await;
        let expected = if role == "revoked" {
            "school_change_target_member_revoked"
        } else {
            "school_change_role_conflict"
        };
        assert!(
            matches!(result, Err(linjian_api::business::Error::Policy(code)) if code == expected)
        );
    }
    sqlx::query("UPDATE school_memberships SET role='member' WHERE school_id=$1 AND account_id=$2")
        .bind(fixture.schools[1])
        .bind(fixture.applicant.id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(fixture.schools[1])
        .execute(&fixture.pool)
        .await
        .unwrap();
    assert!(
        fixture
            .app
            .school_changes
            .review(&fixture.reviewer, id(&request), decision(1), true)
            .await
            .is_err()
    );
    let result = fixture
        .app
        .school_changes
        .cancel(&fixture.applicant, id(&request), 1)
        .await
        .unwrap();
    assert_eq!(result["status"], "cancelled");
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn cancelled_materials_expire_and_cleanup_does_not_ban_reuploading_same_image() {
    let fixture = Fixture::new().await;
    let original = fixture.document().await;
    let repeated = fixture.document().await;
    assert_ne!(original, repeated);
    let input = Submit {
        document_ids: vec![original],
        ..fixture.input().await
    };
    let request = fixture
        .app
        .school_changes
        .submit(&fixture.applicant, input)
        .await
        .unwrap();
    fixture
        .app
        .school_changes
        .cancel(&fixture.applicant, id(&request), 1)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE miniapp_school_change_requests SET closed_at=now()-interval '2 hours' WHERE id=$1",
    )
    .bind(id(&request))
    .execute(&fixture.pool)
    .await
    .unwrap();
    sqlx::query("UPDATE miniapp_school_change_documents SET purge_after=now()-interval '1 second' WHERE request_id=$1").bind(id(&request)).execute(&fixture.pool).await.unwrap();
    assert!(
        fixture
            .app
            .school_changes
            .document(&fixture.applicant, original, None)
            .await
            .is_err()
    );
    let result = fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(result["declared_student_name"], Value::Null);
    fixture.app.school_changes.cleanup().await.unwrap();
    let state: String =
        sqlx::query_scalar("SELECT state FROM miniapp_school_change_documents WHERE id=$1")
            .bind(original)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(state, "deleted");
    assert!(
        !fixture
            .app
            .school_changes
            .document(&fixture.applicant, repeated, None)
            .await
            .unwrap()
            .is_empty()
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn concurrent_submit_and_review_actions_have_only_one_winner() {
    let fixture = Fixture::new().await;
    let input = fixture.input().await;
    let (first, retried) = tokio::join!(
        fixture
            .app
            .school_changes
            .submit(&fixture.applicant, input.clone()),
        fixture.app.school_changes.submit(&fixture.applicant, input)
    );
    let first = first.unwrap();
    assert_eq!(first["id"], retried.unwrap()["id"]);
    let request = id(&first);
    let barrier = tokio::sync::Barrier::new(2);
    let approve = async {
        barrier.wait().await;
        fixture
            .app
            .school_changes
            .review(&fixture.reviewer, request, decision(1), true)
            .await
    };
    let cancel = async {
        barrier.wait().await;
        fixture
            .app
            .school_changes
            .cancel(&fixture.applicant, request, 1)
            .await
    };
    let (approved, cancelled) = tokio::join!(approve, cancel);
    assert_ne!(approved.is_ok(), cancelled.is_ok());
    let status: String =
        sqlx::query_scalar("SELECT status FROM miniapp_school_change_requests WHERE id=$1")
            .bind(request)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert!(matches!(status.as_str(), "approved" | "cancelled"));
    let events: i64 = sqlx::query_scalar("SELECT count(*) FROM miniapp_school_change_events WHERE request_id=$1 AND action IN ('approved','cancelled')").bind(request).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(events, 1);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn account_scoped_http_queries_enforce_no_store_and_jsonapi() {
    use tower::ServiceExt;
    let fixture = Fixture::new().await;
    let router = linjian_api::http::app_router(fixture.app.clone());
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/miniapp/school-change-requests/current")
                .header("authorization", format!("Bearer {}", fixture.token))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["cache-control"], "private, no-store");
    let value: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 100_000).await.unwrap()).unwrap();
    assert_eq!(value, json!({"data":null}));
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/platform/school-change-requests")
                .header("authorization", format!("Bearer {}", fixture.token))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    fixture.request().await;
    let response = router.oneshot(Request::builder().uri(format!("/api/v1/platform/school-change-requests?status=pending&page%5Bnumber%5D=1&created_from=2026-01-01T00:00:00Z&account_id={}", fixture.applicant.id)).header("cookie", format!("linjian_session={}", fixture.reviewer_token)).body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let value: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 100_000).await.unwrap()).unwrap();
    assert_eq!(value["data"].as_array().unwrap().len(), 1);
    let other = fixture
        .app
        .school_changes
        .list(
            &fixture.reviewer,
            &linjian_api::school_changes::domain::Filters {
                account_id: Some(fixture.reviewer.id),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(other.is_empty());
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn account_closure_revokes_material_access_before_physical_cleanup() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    let document = request["documents"][0]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    fixture
        .app
        .school_changes
        .purge_account_data(fixture.applicant.id)
        .await
        .unwrap();
    assert!(
        fixture
            .app
            .school_changes
            .document(&fixture.applicant, document, None)
            .await
            .is_err()
    );
    let result = fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(result["status"], "invalidated");
    assert_eq!(result["result_reason_code"], "account_closed");
    assert_eq!(result["declared_student_name"], Value::Null);
    fixture.app.school_changes.cleanup().await.unwrap();
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn self_review_and_cross_account_documents_are_forbidden() {
    let fixture = Fixture::new().await;
    let document = fixture.document().await;
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'测试审核员学生身份') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile ON CONFLICT DO NOTHING")
        .bind(fixture.reviewer.id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let (_, reviewer_student) = IdentityRepository(fixture.app.pool.clone())
        .session(fixture.reviewer.id, SessionKind::Miniapp, None)
        .await
        .unwrap();
    fixture
        .app
        .school_member_binding
        .bind(&reviewer_student, fixture.schools[0])
        .await
        .unwrap();
    assert!(matches!(
        fixture
            .app
            .school_changes
            .document(&reviewer_student, document, None)
            .await,
        Err(Error::NotFound)
    ));
    let mut input = fixture.input().await;
    input.document_ids = vec![document];
    assert!(matches!(
        fixture
            .app
            .school_changes
            .submit(&reviewer_student, input.clone())
            .await,
        Err(Error::Policy("school_change_document_unavailable"))
    ));
    let mut bytes = Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(3, 2)
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    let own = fixture
        .app
        .school_changes
        .upload(&reviewer_student, bytes.into_inner())
        .await
        .unwrap();
    input.document_ids = vec![id(&own)];
    let request = fixture
        .app
        .school_changes
        .submit(&reviewer_student, input)
        .await
        .unwrap();
    assert!(matches!(
        fixture
            .app
            .school_changes
            .review(&fixture.reviewer, id(&request), decision(1), true)
            .await,
        Err(Error::Policy("school_change_self_review"))
    ));
    assert!(matches!(
        fixture
            .app
            .school_changes
            .review(&fixture.reviewer, id(&request), decision(1), false)
            .await,
        Err(Error::Policy("school_change_self_review"))
    ));
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn approved_material_deletion_failures_do_not_undo_the_result_and_retry() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    let document_id = id(&request["documents"][0]);
    let path = fixture.root.join(format!("{document_id}.blob"));
    sqlx::query("ALTER TABLE miniapp_school_change_documents ADD CONSTRAINT reject_test_deletion CHECK(state<>'deleting')")
        .execute(&fixture.pool).await.unwrap();
    let approved = fixture
        .app
        .school_changes
        .review(&fixture.reviewer, id(&request), decision(1), true)
        .await
        .unwrap();
    assert_eq!(approved["status"], "approved");
    assert_eq!(approved["documents"][0]["available"], false);
    assert!(path.exists());
    assert!(matches!(
        fixture
            .app
            .school_changes
            .document(&fixture.reviewer, document_id, Some(id(&request)))
            .await,
        Err(Error::Policy("school_change_document_unavailable"))
    ));
    sqlx::query("ALTER TABLE miniapp_school_change_documents DROP CONSTRAINT reject_test_deletion")
        .execute(&fixture.pool)
        .await
        .unwrap();
    fixture.app.school_changes.cleanup().await.unwrap();
    assert!(!path.exists());
    let status: String =
        sqlx::query_scalar("SELECT status FROM miniapp_school_change_requests WHERE id=$1")
            .bind(id(&request))
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(status, "approved");
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn physical_deletion_failures_remain_unreadable_and_retry_durably() {
    let fixture = Fixture::new().await;
    let document = fixture.document().await;
    sqlx::query("UPDATE miniapp_school_change_documents SET expires_at=now()-interval '1 second' WHERE id=$1").bind(document).execute(&fixture.pool).await.unwrap();
    let path = fixture.root.join(format!("{document}.blob"));
    let saved = fixture.root.join(format!("{document}.saved"));
    std::fs::rename(&path, &saved).unwrap();
    std::fs::create_dir(&path).unwrap();
    fixture.app.school_changes.cleanup().await.unwrap();
    let state: String =
        sqlx::query_scalar("SELECT state FROM miniapp_school_change_documents WHERE id=$1")
            .bind(document)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(state, "deleting");
    assert!(
        fixture
            .app
            .school_changes
            .document(&fixture.applicant, document, None)
            .await
            .is_err()
    );
    std::fs::remove_dir(&path).unwrap();
    std::fs::rename(saved, path).unwrap();
    sqlx::query("UPDATE miniapp_school_change_documents SET retry_at=now() WHERE id=$1")
        .bind(document)
        .execute(&fixture.pool)
        .await
        .unwrap();
    fixture.app.school_changes.cleanup().await.unwrap();
    let state: String =
        sqlx::query_scalar("SELECT state FROM miniapp_school_change_documents WHERE id=$1")
            .bind(document)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(state, "deleted");
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn profile_revision_updates_do_not_invalidate_pending_requests() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    Users(fixture.pool.clone())
        .profile(
            &fixture.applicant,
            linjian_api::miniapp_users::domain::ProfileInput {
                nickname: "新的普通昵称".into(),
                avatar_asset_id: None,
                default_avatar_key: None,
                revision: fixture.revision().await,
            },
        )
        .await
        .unwrap();
    let result = fixture
        .app
        .school_changes
        .review(&fixture.reviewer, id(&request), decision(1), true)
        .await
        .unwrap();
    assert_eq!(result["status"], "approved");
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn a_role_grant_holding_the_shared_account_lock_cannot_be_overwritten() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    let request = id(&request);
    let mut grant = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
        .bind(fixture.applicant.id)
        .fetch_one(&mut *grant)
        .await
        .unwrap();
    let barrier = tokio::sync::Barrier::new(2);
    let approval = async {
        barrier.wait().await;
        fixture
            .app
            .school_changes
            .review(&fixture.reviewer, request, decision(1), true)
            .await
    };
    let commit_role = async {
        barrier.wait().await;
        sqlx::query(
            "INSERT INTO school_memberships(school_id,account_id,role) VALUES($1,$2,'operator')",
        )
        .bind(fixture.schools[1])
        .bind(fixture.applicant.id)
        .execute(&mut *grant)
        .await
        .unwrap();
        grant.commit().await.unwrap();
    };
    let (approved, ()) = tokio::join!(approval, commit_role);
    assert!(approved.is_err());
    let role: String = sqlx::query_scalar(
        "SELECT role FROM school_memberships WHERE school_id=$1 AND account_id=$2",
    )
    .bind(fixture.schools[1])
    .bind(fixture.applicant.id)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(role, "operator");
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn school_change_results_survive_binding_revocation_and_school_unavailability() {
    use linjian_api::community::domain::account_notifications::AccountNotificationQuery;
    use tower::ServiceExt;
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    fixture
        .app
        .school_changes
        .review(&fixture.reviewer, id(&request), decision(1), true)
        .await
        .unwrap();
    assert!(
        fixture
            .app
            .community
            .account_notifications
            .account_notification_summary(&fixture.applicant)
            .await
            .is_err()
    );
    // Reauthenticate into the new school; the result belongs to the same account.
    let (token, actor) = IdentityRepository(fixture.app.pool.clone())
        .session(fixture.applicant.id, SessionKind::Miniapp, None)
        .await
        .unwrap();
    let system = AccountNotificationQuery {
        category: Some("system".into()),
        ..Default::default()
    };
    let results = fixture
        .app
        .community
        .account_notifications
        .account_notifications(&actor, system.clone())
        .await
        .unwrap();
    assert_eq!(results.len(), 1);
    let notice = &results[0];
    assert_eq!(notice["scope"], "account");
    assert_eq!(notice["school_id"], Value::Null);
    assert_eq!(notice["payload"]["request_id"], request["id"]);
    assert_eq!(notice["payload"]["to_school_name"], "目标学校");
    assert_eq!(notice["target_post_id"], Value::Null);
    assert_eq!(notice["target_comment_id"], Value::Null);
    for key in [
        "declared_student_name",
        "declared_student_number",
        "reason",
        "documents",
        "reviewed_by",
        "result_reason",
    ] {
        assert!(notice["payload"].get(key).is_none(), "{key}");
    }
    // Cross-account and admin-browser reads never acquire ownership.
    assert!(
        fixture
            .app
            .community
            .account_notifications
            .read_account_notification(&fixture.reviewer, id(notice))
            .await
            .is_err()
    );
    let other_id = linjian_api::miniapp_users::north::local::register(
        &Users(fixture.pool.clone()),
        "test-app",
        "other-result-recipient",
    )
    .await
    .unwrap();
    let (_, other) = IdentityRepository(fixture.app.pool.clone())
        .session(other_id, SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert!(
        fixture
            .app
            .community
            .account_notifications
            .read_account_notification(&other, id(notice))
            .await
            .is_err()
    );
    // Old-school messages cannot follow the account into the new school.
    sqlx::query(
        "INSERT INTO notifications(id,school_id,account_id,kind) VALUES($1,$2,$3,'follow')",
    )
    .bind(Uuid::new_v4())
    .bind(fixture.schools[0])
    .bind(actor.id)
    .execute(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(
        fixture
            .app
            .community
            .account_notifications
            .account_notifications(&actor, Default::default())
            .await
            .unwrap()
            .len(),
        1
    );
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(fixture.schools[1])
        .execute(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(
        fixture
            .app
            .community
            .account_notifications
            .account_notifications(&actor, system)
            .await
            .unwrap()
            .len(),
        1
    );
    let summary = fixture
        .app
        .community
        .account_notifications
        .account_notification_summary(&actor)
        .await
        .unwrap();
    assert_eq!(
        (summary.unread_count, summary.system, summary.follow),
        (1, 1, 0)
    );
    let router = linjian_api::http::app_router(fixture.app.clone());
    let response = router
        .oneshot(
            Request::builder()
                .uri("/api/v1/miniapp/notifications?category=system")
                .header("authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["cache-control"], "private, no-store");
    fixture
        .app
        .community
        .account_notifications
        .read_account_notification(&actor, id(notice))
        .await
        .unwrap();
    let first = fixture
        .app
        .community
        .account_notifications
        .account_notifications(&actor, Default::default())
        .await
        .unwrap()[0]["read_at"]
        .clone();
    fixture
        .app
        .community
        .account_notifications
        .read_account_notification(&actor, id(notice))
        .await
        .unwrap();
    assert_eq!(
        fixture
            .app
            .community
            .account_notifications
            .account_notifications(&actor, Default::default())
            .await
            .unwrap()[0]["read_at"],
        first
    );
    assert_eq!(
        fixture
            .app
            .community
            .account_notifications
            .account_notification_summary(&actor)
            .await
            .unwrap()
            .unread_count,
        0
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn result_notification_failure_rolls_back_approval_and_binding() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    sqlx::raw_sql("CREATE FUNCTION reject_result_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.scope='account' THEN RAISE EXCEPTION 'synthetic notification failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_result_notice BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION reject_result_notice();")
        .execute(&fixture.pool).await.unwrap();
    assert!(
        fixture
            .app
            .school_changes
            .review(&fixture.reviewer, id(&request), decision(1), true)
            .await
            .is_err()
    );
    let stored = fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(stored["status"], "pending");
    assert_eq!(stored["revision"], 1);
    let bound: Uuid = sqlx::query_scalar("SELECT bound_school_id FROM accounts WHERE id=$1")
        .bind(fixture.applicant.id)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(bound, fixture.schools[0]);
    IdentityRepository(fixture.app.pool.clone())
        .authenticate(&fixture.token, SessionKind::Miniapp)
        .await
        .unwrap();
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn timeout_and_rejection_results_are_deduplicated_and_cancellation_is_silent() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    make_overdue(&fixture, id(&request)).await;
    fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap();
    fixture.app.school_changes.cleanup().await.unwrap();
    fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap();
    let rows = fixture
        .app
        .community
        .account_notifications
        .account_notifications(&fixture.applicant, Default::default())
        .await
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["payload"]["reason_code"], "review_timeout");
    sqlx::query(
        "UPDATE miniapp_school_change_requests SET submitted_at=now()-interval '1 day' WHERE id=$1",
    )
    .bind(id(&request))
    .execute(&fixture.pool)
    .await
    .unwrap();
    let next = fixture.request().await;
    fixture
        .app
        .school_changes
        .cancel(&fixture.applicant, id(&next), 1)
        .await
        .unwrap();
    assert_eq!(
        fixture
            .app
            .community
            .account_notifications
            .account_notifications(&fixture.applicant, Default::default())
            .await
            .unwrap()
            .len(),
        1
    );
    sqlx::query(
        "UPDATE miniapp_school_change_requests SET submitted_at=now()-interval '1 day' WHERE id=$1",
    )
    .bind(id(&next))
    .execute(&fixture.pool)
    .await
    .unwrap();
    let rejected = fixture.request().await;
    fixture
        .app
        .school_changes
        .review(
            &fixture.reviewer,
            id(&rejected),
            Decision {
                revision: 1,
                reason: "内部不公开的审核信息".into(),
            },
            false,
        )
        .await
        .unwrap();
    assert!(
        fixture
            .app
            .school_changes
            .review(&fixture.reviewer, id(&rejected), decision(1), false)
            .await
            .is_err()
    );
    let rows = fixture
        .app
        .community
        .account_notifications
        .account_notifications(&fixture.applicant, Default::default())
        .await
        .unwrap();
    assert_eq!(rows.len(), 2);
    assert!(!serde_json::to_string(&rows).unwrap().contains("内部不公开"));
    assert_eq!(
        fixture
            .app
            .community
            .account_notifications
            .account_notification_summary(&fixture.applicant)
            .await
            .unwrap()
            .system,
        2
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn school_change_reads_use_snapshots_and_reject_revoked_actors() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    let document = id(&request["documents"][0]);
    let mut writer = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
        .bind(fixture.applicant.id)
        .execute(&mut *writer)
        .await
        .unwrap();
    sqlx::query("SELECT account_id FROM miniapp_users WHERE account_id=$1 FOR UPDATE")
        .bind(fixture.applicant.id)
        .execute(&mut *writer)
        .await
        .unwrap();
    tokio::time::timeout(
        std::time::Duration::from_secs(2),
        fixture.app.school_changes.current(&fixture.applicant),
    )
    .await
    .expect("current GET must not wait for identity writer")
    .unwrap();
    tokio::time::timeout(
        std::time::Duration::from_secs(2),
        fixture
            .app
            .school_changes
            .detail(&fixture.applicant, id(&request), false),
    )
    .await
    .expect("detail GET must not wait for identity writer")
    .unwrap();
    writer.rollback().await.unwrap();
    let mut writer = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT account_id FROM miniapp_users WHERE account_id=$1 FOR UPDATE")
        .bind(fixture.applicant.id)
        .execute(&mut *writer)
        .await
        .unwrap();
    tokio::time::timeout(
        std::time::Duration::from_secs(2),
        fixture
            .app
            .school_changes
            .document(&fixture.applicant, document, None),
    )
    .await
    .expect("document GET must not wait for identity writer")
    .unwrap();
    writer.rollback().await.unwrap();
    let schema = fixture.schema.clone();
    let single = sqlx::postgres::PgPoolOptions::new()
        .max_connections(1)
        .after_connect(move |connection, _| {
            let sql = format!("SET search_path TO {schema}");
            Box::pin(async move {
                sqlx::query(sqlx::AssertSqlSafe(sql))
                    .execute(connection)
                    .await?;
                Ok(())
            })
        })
        .connect(&std::env::var("LINJIAN_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    let single_repo = linjian_api::school_changes::south::adapter::postgres::Repository::new(
        single.clone(),
        fixture.app.school_changes.0.settings.clone(),
    );
    use linjian_api::school_changes::south::port::Store;
    tokio::time::timeout(
        std::time::Duration::from_secs(2),
        single_repo.document(&fixture.applicant, document, None),
    )
    .await
    .expect("private document reads must work with a one-connection pool")
    .unwrap();
    single.close().await;
    sqlx::query("DELETE FROM sessions WHERE token_hash=$1")
        .bind(&fixture.applicant.session_hash)
        .execute(&fixture.pool)
        .await
        .unwrap();
    assert!(matches!(
        fixture.app.school_changes.current(&fixture.applicant).await,
        Err(Error::Unauthorized)
    ));
    assert!(matches!(
        fixture
            .app
            .school_changes
            .document(&fixture.applicant, document, None)
            .await,
        Err(Error::Unauthorized)
    ));
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn projected_timeout_revision_cannot_be_used_to_approve_an_expired_request() {
    let fixture = Fixture::new().await;
    let request = fixture.request().await;
    make_overdue(&fixture, id(&request)).await;
    let projected = fixture
        .app
        .school_changes
        .current(&fixture.applicant)
        .await
        .unwrap()
        .unwrap();
    let result = fixture
        .app
        .school_changes
        .review(
            &fixture.reviewer,
            id(&request),
            decision(projected["revision"].as_i64().unwrap()),
            true,
        )
        .await;
    assert!(matches!(
        result,
        Err(Error::Policy("school_change_review_timeout"))
    ));
    let stored: (String, i64) =
        sqlx::query_as("SELECT status,revision FROM miniapp_school_change_requests WHERE id=$1")
            .bind(id(&request))
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(stored, ("rejected".into(), 2));
    let bound: Uuid = sqlx::query_scalar("SELECT bound_school_id FROM accounts WHERE id=$1")
        .bind(fixture.applicant.id)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(bound, fixture.schools[0]);
    fixture.close().await;
}
