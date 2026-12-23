use crate::{
    Body, PgPool, Request, ServiceExt, StatusCode, Uuid, Value, bootstrap, database, isolated,
    json, to_bytes,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::SessionKind,
    schools::domain::school_recommendations::{OnboardingQuery, Query, Scene},
};

fn location(scene: Scene) -> Query {
    Query {
        latitude: 23.1,
        longitude: 113.3,
        coordinate_system: "gcj02".into(),
        scene,
    }
}

async fn call(
    router: &axum::Router,
    path: &str,
    input: Value,
    token: Option<&str>,
    origin: bool,
) -> (StatusCode, Value) {
    let mut request = Request::builder()
        .uri(path)
        .method("POST")
        .header("content-type", "application/vnd.api+json");
    if let Some(token) = token {
        request = request.header("authorization", format!("Bearer {token}"));
    }
    if origin {
        request = request.header("origin", "http://localhost:5173");
    }
    let response = router
        .clone()
        .oneshot(
            request
                .body(Body::from(
                    json!({"data":{"type":"school-recommendation-queries","attributes":input}})
                        .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.headers()["cache-control"], "private, no-store");
    let status = response.status();
    let document =
        serde_json::from_slice(&to_bytes(response.into_body(), 1024 * 1024).await.unwrap())
            .unwrap();
    (status, document)
}

async fn counts(pool: &PgPool) -> Value {
    sqlx::query_scalar("SELECT jsonb_build_array((SELECT count(*) FROM school_memberships),(SELECT count(*) FROM audit_events),(SELECT count(*) FROM forum_outbox),(SELECT count(*) FROM miniapp_school_change_requests),(SELECT count(*) FROM accounts WHERE bound_school_id IS NOT NULL))").fetch_one(pool).await.unwrap()
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn school_recommendations_are_nearest_five_read_only_and_permission_scoped() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("school_recommendations_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let router = linjian_api::http::app_router(app.clone());
    let user = linjian_api::miniapp_users::north::local::register(
        &linjian_api::miniapp_users::south::adapter::postgres::Repository(pool.clone()),
        "school-recommendations",
        "user",
    )
    .await
    .unwrap();
    let (token, actor) = IdentityRepository(app.pool.clone())
        .session(user, SessionKind::Miniapp, None)
        .await
        .unwrap();
    let before = counts(&pool).await;
    let mut schools = Vec::new();
    for amount in [0, 1, 4, 5, 6, 35] {
        while schools.len() < amount {
            let index = schools.len();
            let id = Uuid::new_v4();
            sqlx::query("INSERT INTO schools(id,name,latitude,longitude) VALUES($1,$2,$3,$4)")
                .bind(id)
                .bind(format!("学校{:03}", 100 - index))
                .bind(23.1 + index as f64 * 0.01)
                .bind(113.3)
                .execute(&pool)
                .await
                .unwrap();
            schools.push(id);
        }
        let rows = app
            .school_recommendations
            .school_recommendations(&actor, &location(Scene::Binding))
            .await
            .unwrap();
        assert_eq!(rows.len(), amount.min(5));
        for (index, row) in rows.iter().enumerate() {
            assert_eq!(row.school["id"], schools[index].to_string());
            assert!(row.distance_m.is_finite() && row.distance_m >= 0.0);
            assert!(row.school.get("config").is_none());
            assert!(row.school.get("logo_asset_id").is_none());
        }
        for pair in rows.windows(2) {
            assert!(pair[0].distance_m <= pair[1].distance_m);
        }
    }
    assert_eq!(counts(&pool).await, before);
    let input =
        json!({"latitude":23.1,"longitude":113.3,"coordinate_system":"gcj02","scene":"binding"});
    assert_eq!(
        call(
            &router,
            "/api/v1/school-recommendations",
            input.clone(),
            None,
            false
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
    let (status, document) = call(
        &router,
        "/api/v1/school-recommendations",
        input.clone(),
        Some(&token),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(document["data"].as_array().unwrap().len(), 5);
    assert_eq!(document["meta"]["limit"], 5);
    assert!(document["meta"].get("latitude").is_none());
    let directory = app.onboarding.schools("学校066", 1).await.unwrap();
    assert_eq!(directory[0]["id"], schools[34].to_string());
    sqlx::query("UPDATE schools SET latitude=23.1 WHERE id=$1")
        .bind(schools[1])
        .execute(&pool)
        .await
        .unwrap();
    let tied = app
        .school_recommendations
        .school_recommendations(&actor, &location(Scene::Binding))
        .await
        .unwrap();
    let mut expected = [schools[0], schools[1]];
    expected.sort();
    assert_eq!(tied[0].school["id"], expected[0].to_string());
    assert_eq!(tied[1].school["id"], expected[1].to_string());
    assert!(tied[0].distance_m < 0.001);
    app.school_member_binding
        .bind(&actor, schools[34])
        .await
        .unwrap();
    assert!(
        app.school_recommendations
            .school_recommendations(&actor, &location(Scene::Binding))
            .await
            .is_err()
    );
    let rows = app
        .school_recommendations
        .school_recommendations(&actor, &location(Scene::Browsing))
        .await
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].school["id"], schools[34].to_string());
    sqlx::query("UPDATE school_memberships SET role='revoked' WHERE account_id=$1")
        .bind(user)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.school_recommendations
            .school_recommendations(&actor, &location(Scene::Browsing))
            .await
            .unwrap()
            .is_empty()
    );
    sqlx::query("UPDATE miniapp_users SET status='banned' WHERE account_id=$1")
        .bind(user)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.school_recommendations
            .school_recommendations(&actor, &location(Scene::Browsing))
            .await
            .is_err()
    );
    sqlx::query("UPDATE miniapp_users SET status='normal' WHERE account_id=$1")
        .bind(user)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("DELETE FROM sessions WHERE account_id=$1")
        .bind(user)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.school_recommendations
            .school_recommendations(&actor, &location(Scene::Browsing))
            .await
            .is_err()
    );

    let attempt = app
        .onboarding
        .start("school-recommendations", "new-user")
        .await
        .unwrap();
    let ticket = attempt["ticket"].as_str().unwrap();
    let query = OnboardingQuery {
        ticket: ticket.into(),
        latitude: 23.1,
        longitude: 113.3,
        coordinate_system: "gcj02".into(),
    };
    let before = counts(&pool).await;
    assert_eq!(
        app.school_recommendations
            .onboarding_school_recommendations(&query)
            .await
            .unwrap()
            .len(),
        5
    );
    assert_eq!(counts(&pool).await, before);
    let ticket_input =
        json!({"latitude":23.1,"longitude":113.3,"coordinate_system":"gcj02","ticket":ticket});
    assert_eq!(
        call(
            &router,
            "/api/v1/onboarding/school-recommendations",
            ticket_input.clone(),
            None,
            true
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        call(
            &router,
            "/api/v1/onboarding/school-recommendations",
            ticket_input,
            None,
            false
        )
        .await
        .0,
        StatusCode::OK
    );
    sqlx::query("UPDATE miniapp_onboarding_attempts SET cancelled=true WHERE token_hash=$1")
        .bind(linjian_api::business::hash(ticket))
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.school_recommendations
            .onboarding_school_recommendations(&query)
            .await
            .is_err()
    );
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(schools[0])
        .execute(&pool)
        .await
        .unwrap();
    let another = app
        .onboarding
        .start("school-recommendations", "another-user")
        .await
        .unwrap();
    let query = OnboardingQuery {
        ticket: another["ticket"].as_str().unwrap().into(),
        ..query
    };
    assert!(
        app.school_recommendations
            .onboarding_school_recommendations(&query)
            .await
            .unwrap()
            .iter()
            .all(|row| row.school["id"] != schools[0].to_string())
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn baseline_requires_coordinates_and_rejects_checksum_mismatches() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("school_coordinates_baseline_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    database::migrate(&pool).await.unwrap();
    assert!(
        sqlx::query("INSERT INTO schools(id,name) VALUES(gen_random_uuid(),'缺少坐标')")
            .execute(&pool)
            .await
            .is_err()
    );
    let school = Uuid::now_v7();
    sqlx::query("INSERT INTO schools(id,name,latitude,longitude) VALUES($1,'完整坐标',0,0)")
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        sqlx::query("UPDATE schools SET latitude=NULL WHERE id=$1")
            .bind(school)
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(
        sqlx::query("UPDATE schools SET longitude=NULL WHERE id=$1")
            .bind(school)
            .execute(&pool)
            .await
            .is_err()
    );
    sqlx::query("UPDATE _sqlx_migrations SET checksum=decode('00','hex') WHERE version=1")
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        database::migrate(&pool).await,
        Err(sqlx::migrate::MigrateError::VersionMismatch(1))
    ));
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn school_coordinates_are_required_without_breaking_partial_updates() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("school_coordinates_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap(
            "coordinates-root",
            "平台",
            "test-password-long-enough",
            true,
        )
        .await
        .unwrap();
    let (token, actor) = IdentityRepository(app.pool.clone())
        .session(
            root,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let valid = json!({"name":"零坐标","latitude":0,"longitude":0,"province":"广东省","city":"广州市","area":"天河区"});
    let router = linjian_api::http::app_router(app.clone());
    for key in ["province", "city", "area", "latitude", "longitude"] {
        let mut missing = valid.clone();
        missing.as_object_mut().unwrap().remove(key);
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/schools")
                    .header("Cookie", format!("linjian_session={token}"))
                    .header("Origin", "http://localhost:5173")
                    .header("X-CSRF-Token", &actor.csrf)
                    .header("Content-Type", "application/vnd.api+json")
                    .body(Body::from(
                        json!({"data":{"type":"schools","attributes":missing}}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            StatusCode::UNPROCESSABLE_ENTITY,
            "missing {key}"
        );
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM schools")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    for input in [
        json!({"name":"空学校"}),
        json!({"name":"缺经度","latitude":0}),
        json!({"name":"清空","latitude":null,"longitude":null}),
    ] {
        assert!(
            linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
                .save_school(&actor, None, input)
                .await
                .is_err()
        );
    }
    let school = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .save_school(
            &actor,
            None,
            json!({"name":"零坐标","latitude":0,"longitude":0,"province":"广东省","city":"广州市","area":"天河区"}),
        )
        .await
        .unwrap();
    let updated = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .save_school(
            &actor,
            Some(school.id),
            json!({"revision":school.revision,"theme_primary":"#abc"}),
        )
        .await
        .unwrap();
    assert_eq!(updated.latitude, 0.0);
    assert_eq!(updated.longitude, 0.0);
    assert_eq!(updated.province, "广东省");
    assert_eq!(updated.city, "广州市");
    assert_eq!(updated.area, "天河区");
    for key in ["province", "city", "area", "latitude", "longitude"] {
        for value in [Value::Null, json!(""), json!(" \t\n ")] {
            let mut attributes = json!({"revision":updated.revision});
            attributes[key] = value;
            let response = router
                .clone()
                .oneshot(
                    Request::builder()
                        .method("PUT")
                        .uri(format!("/api/v1/schools/{}", school.id))
                        .header("Cookie", format!("linjian_session={token}"))
                        .header("Origin", "http://localhost:5173")
                        .header("X-CSRF-Token", &actor.csrf)
                        .header("Content-Type", "application/vnd.api+json")
                        .body(Body::from(
                            json!({"data":{"type":"schools","attributes":attributes}}).to_string(),
                        ))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(
                response.status(),
                StatusCode::UNPROCESSABLE_ENTITY,
                "clear {key}"
            );
        }
    }
    let unchanged = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .school_detail(&actor, school.id)
        .await
        .unwrap();
    assert_eq!(unchanged.revision, updated.revision);
    assert_eq!(unchanged.area, "天河区");
    assert!(
        linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
            .save_school(
                &actor,
                Some(school.id),
                json!({"revision":updated.revision,"latitude":null,"longitude":null})
            )
            .await
            .is_err()
    );
    assert!(
        sqlx::query("INSERT INTO schools(id,name) VALUES(gen_random_uuid(),'禁止空坐标')")
            .execute(&pool)
            .await
            .is_err()
    );
    // Old blank regions remain readable, but a subsequent write must complete them.
    sqlx::query("UPDATE schools SET area='' WHERE id=$1")
        .bind(school.id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
            .school_detail(&actor, school.id)
            .await
            .unwrap()
            .area,
        ""
    );
    assert!(
        linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
            .save_school(
                &actor,
                Some(school.id),
                json!({"revision":updated.revision,"short_name":"新简称"})
            )
            .await
            .is_err()
    );
    let repaired = linjian_api::schools::south::adapter::postgres::Repository(app.pool.clone())
        .save_school(
            &actor,
            Some(school.id),
            json!({"revision":updated.revision,"area":"天河区"}),
        )
        .await
        .unwrap();
    assert_eq!(repaired.area, "天河区");
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
