use super::{
    Body, PgPool, Request, ServiceExt, StatusCode, Uuid, Value, bootstrap, database, isolated,
    json, to_bytes,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::SessionKind,
    schools::domain::permissions::{CATALOG_VERSION, Effect, Override, Save},
};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn school_verification_review_enforces_kind_scope_and_live_overrides() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated URL required"),
    )
    .await
    .unwrap();
    let schema = format!("verification_review_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let password = "test-password-at-least-12";
    let origin = "http://localhost:5173";
    let root = app
        .managed_accounts
        .bootstrap("root", "平台", password, true)
        .await
        .unwrap();
    let (_, root_actor) = IdentityRepository(app.pool.clone())
        .session(root, SessionKind::AdminBrowser, Some(origin))
        .await
        .unwrap();
    let create = async |name| {
        let result = app
            .schools
            .create(
                &root_actor,
                name,
                23.1,
                113.3,
                ["广东省", "广州市", "天河区"],
            )
            .await
            .unwrap();
        result["id"].as_str().unwrap().parse::<Uuid>().unwrap()
    };
    let school = create("审核学校").await;
    let other = create("其他学校").await;
    let manager = app
        .managed_accounts
        .bootstrap("manager", "校管", password, false)
        .await
        .unwrap();
    let operator = app
        .managed_accounts
        .bootstrap("operator", "运营", password, false)
        .await
        .unwrap();
    let applicant = app
        .managed_accounts
        .bootstrap("applicant", "申请人", password, false)
        .await
        .unwrap();
    for (account, role) in [(manager, "admin"), (operator, "operator")] {
        sqlx::query(
            "INSERT INTO school_memberships(school_id, account_id, role) VALUES ($1,$2,$3)",
        )
        .bind(school)
        .bind(account)
        .bind(role)
        .execute(&pool)
        .await
        .unwrap();
    }
    sqlx::query("UPDATE accounts SET bound_school_id=$1 WHERE id=$2")
        .bind(school)
        .bind(applicant)
        .execute(&pool)
        .await
        .unwrap();
    let (token, manager_actor) = IdentityRepository(app.pool.clone())
        .session(manager, SessionKind::AdminBrowser, Some(origin))
        .await
        .unwrap();
    let (operator_token, _) = IdentityRepository(app.pool.clone())
        .session(operator, SessionKind::AdminBrowser, Some(origin))
        .await
        .unwrap();
    let student = Uuid::new_v4();
    let merchant = Uuid::new_v4();
    let foreign = Uuid::new_v4();
    for (id, campus, kind) in [
        (student, school, "student"),
        (merchant, school, "merchant"),
        (foreign, other, "student"),
    ] {
        sqlx::query("INSERT INTO verification_applications(id,school_id,account_id,kind,submitted_at,deadline,business) VALUES($1,$2,$3,$4,now(),now()+interval '1 hour',CASE WHEN $4='merchant' THEN '{\"tax_number\":\"fixture\"}'::jsonb END)")
            .bind(id).bind(campus).bind(applicant).bind(kind).execute(&pool).await.unwrap();
    }
    let material = Uuid::new_v4();
    sqlx::query("INSERT INTO verification_materials(id,school_id,account_id,application_id,purpose,store_id,size_bytes,hash,ready,delete_at) VALUES($1,$2,$3,$4,'license',$1,1,'fixture',true,now()+interval '1 hour')")
        .bind(material).bind(school).bind(applicant).bind(merchant).execute(&pool).await.unwrap();

    let router = linjian_api::http::app_router(app.clone());
    let route = format!("/api/v1/schools/{school}/verification-applications");
    let get = |path: String, session: &str| {
        router.clone().oneshot(
            Request::builder()
                .uri(path)
                .header("Cookie", format!("linjian_session={session}"))
                .body(Body::empty())
                .unwrap(),
        )
    };
    let reject = |id, csrf: &str| {
        router.clone().oneshot(Request::builder().method("POST").uri(format!("{route}/{id}/decisions"))
            .header("Origin", origin).header("X-CSRF-Token", csrf).header("Cookie", format!("linjian_session={token}"))
            .header("Content-Type", "application/vnd.api+json").body(Body::from(json!({"data":{"type":"verification-decisions","attributes":{"revision":1,"decision":"rejected","reason":"证明信息不符"}}}).to_string())).unwrap())
    };
    let initial = get(route.clone(), &token).await.unwrap();
    assert_eq!(initial.status(), StatusCode::OK);
    assert_eq!(initial.headers()["cache-control"], "private, no-store");
    let initial: Value =
        serde_json::from_slice(&to_bytes(initial.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(initial["data"].as_array().unwrap().len(), 1);
    assert_eq!(initial["data"][0]["id"], student.to_string());
    assert_eq!(
        get(route.clone(), &operator_token).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        get(format!("{route}?kind=merchant"), &token)
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        get(format!("{route}/{foreign}"), &token)
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        get(format!("{route}/{merchant}"), &token)
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        get(format!("{route}/{merchant}/materials/{material}"), &token)
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        get(format!("{route}/{merchant}/student-number"), &token)
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        reject(merchant, &manager_actor.csrf)
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        reject(student, "invalid").await.unwrap().status(),
        StatusCode::FORBIDDEN
    );

    let student_key = "identity.verification.student.review";
    let merchant_key = "identity.verification.merchant.review";
    let override_permission = |key: &str, effect| Override {
        permission_key: key.into(),
        effect,
    };
    let save = |revision: &str, overrides| {
        app.school_permissions.save_authorization(
            &root_actor,
            school,
            manager,
            Save {
                catalog_version: CATALOG_VERSION.into(),
                expected_revision: revision.into(),
                role: "admin".into(),
                overrides,
                reason: "审核职责调整".into(),
            },
        )
    };
    save("0", vec![override_permission(merchant_key, Effect::Allow)])
        .await
        .unwrap();
    let allowed = get(format!("{route}?kind=merchant"), &token).await.unwrap();
    assert_eq!(allowed.status(), StatusCode::OK);
    let allowed: Value =
        serde_json::from_slice(&to_bytes(allowed.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(allowed["data"][0]["attributes"]["business"], Value::Null);
    assert_eq!(allowed["data"][0]["attributes"]["materials"], json!([]));
    let detail = get(format!("{route}/{merchant}"), &token).await.unwrap();
    let detail: Value =
        serde_json::from_slice(&to_bytes(detail.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(
        detail["data"]["attributes"]["business"]["tax_number"],
        "fixture"
    );
    assert_eq!(
        get(format!("{route}/{student}/materials/{material}"), &token)
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );

    save(
        "1",
        vec![
            override_permission(student_key, Effect::Deny),
            override_permission(merchant_key, Effect::Allow),
        ],
    )
    .await
    .unwrap();
    assert_eq!(
        get(format!("{route}/{student}"), &token)
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    let (first, second) = tokio::join!(
        reject(merchant, &manager_actor.csrf),
        reject(merchant, &manager_actor.csrf)
    );
    let mut statuses = [first.unwrap().status(), second.unwrap().status()];
    statuses.sort();
    assert_eq!(statuses, [StatusCode::OK, StatusCode::CONFLICT]);
    let closed = get(format!("{route}/{merchant}"), &token).await.unwrap();
    let closed: Value =
        serde_json::from_slice(&to_bytes(closed.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(closed["data"]["attributes"]["business"], Value::Null);
    assert_eq!(closed["data"]["attributes"]["status"], "rejected");
    let audit: i64 = sqlx::query_scalar("SELECT count(*) FROM verification_audit WHERE application_id=$1 AND actor_id=$2 AND action='school_rejected'").bind(merchant).bind(manager).fetch_one(&pool).await.unwrap();
    let notification: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notifications WHERE object_id=$1 AND kind='verification_result'",
    )
    .bind(merchant)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!((audit, notification), (1, 1));

    save("2", vec![override_permission(student_key, Effect::Deny)])
        .await
        .unwrap();
    assert_eq!(
        get(route, &token).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        get("/api/v1/platform/verification-applications".into(), &token)
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );

    drop(router);
    drop(app);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
