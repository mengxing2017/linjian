use crate::{
    Body, Request, ServiceExt, StatusCode, Uuid, Value, bootstrap, database, json, to_bytes,
};
use axum::{Router, response::Response};
use linjian_api::business::{Error, SessionKind};

const ORIGIN: &str = "http://localhost:5173";
const PASSWORD: &str = "test-password-at-least-12";
const COLLECTION: &str = "/api/v1/platform-admins";

async fn request(
    router: &Router,
    method: &str,
    path: &str,
    session: &(String, String),
    origin: Option<&str>,
    csrf: Option<&str>,
    input: Option<&Value>,
) -> Response {
    let mut builder = Request::builder()
        .method(method)
        .uri(path)
        .header("cookie", format!("linjian_session={}", session.0))
        .header("content-type", "application/vnd.api+json");
    if let Some(origin) = origin {
        builder = builder.header("origin", origin);
    }
    if let Some(csrf) = csrf {
        builder = builder.header("x-csrf-token", csrf);
    }
    let body = input.map_or_else(Body::empty, |input| Body::from(input.to_string()));
    router
        .clone()
        .oneshot(builder.body(body).unwrap())
        .await
        .unwrap()
}

async fn document(response: Response, status: StatusCode) -> Value {
    let actual_status = response.status();
    let bytes = to_bytes(response.into_body(), 16384).await.unwrap();
    let document: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(actual_status, status, "{document}");
    document
}

async fn login(router: &Router, pool: &sqlx::PgPool, username: &str) -> (String, String) {
    let response = super::admin_login_tests::login(router, pool, username, PASSWORD, ORIGIN).await;
    let token = response.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .strip_prefix("linjian_session=")
        .unwrap()
        .to_owned();
    let result = document(response, StatusCode::OK).await;
    (
        token,
        result["data"]["attributes"]["csrf"]
            .as_str()
            .unwrap()
            .to_owned(),
    )
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn platform_admin_accounts_enforce_authorization_and_serialize_deletion() {
    let url = std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required");
    let admin = sqlx::PgPool::connect(&url).await.unwrap();
    let schema = format!("platform_admin_{}", Uuid::new_v4().simple());
    let pool = super::isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app =
        bootstrap::build_application(pool.clone(), super::admin_login_tests::options(&pool).await);
    let router = linjian_api::http::app_router(app.clone());
    let root = app
        .managed_accounts
        .bootstrap("root", "Root", PASSWORD, true)
        .await
        .unwrap();
    let inactive = app
        .managed_accounts
        .bootstrap("inactive", "Inactive", PASSWORD, true)
        .await
        .unwrap();
    let ordinary = app
        .managed_accounts
        .bootstrap("ordinary", "Ordinary", PASSWORD, false)
        .await
        .unwrap();
    sqlx::query("UPDATE accounts SET active=false WHERE id=$1")
        .bind(inactive)
        .execute(&pool)
        .await
        .unwrap();
    let root_session = login(&router, &pool, "root").await;
    let ordinary_session = login(&router, &pool, "ordinary").await;
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../api-contract/fixtures/platform-admin-accounts.json"
    ))
    .unwrap();
    let create = &fixture["create"];
    let status = |target, session: &(String, String), input: &Value| {
        let router = router.clone();
        let session = session.clone();
        let input = input.clone();
        async move {
            request(
                &router,
                "PUT",
                &format!("{COLLECTION}/{target}/status"),
                &session,
                Some(ORIGIN),
                Some(&session.1),
                Some(&input),
            )
            .await
        }
    };
    let disable = &fixture["disable"];
    let enable = json!({"data":{"type":"accounts","attributes":{"active":true}}});
    for input in [disable, &enable] {
        let rejected = document(
            status(root, &root_session, input).await,
            StatusCode::FORBIDDEN,
        )
        .await;
        assert_eq!(
            rejected["errors"][0]["code"],
            "cannot_change_own_account_status"
        );
    }
    assert_eq!(
        status(root, &ordinary_session, disable).await.status(),
        StatusCode::FORBIDDEN
    );
    let delete = |target, session: &(String, String)| {
        let router = router.clone();
        let session = session.clone();
        async move {
            request(
                &router,
                "DELETE",
                &format!("{COLLECTION}/{target}"),
                &session,
                Some(ORIGIN),
                Some(&session.1),
                None,
            )
            .await
        }
    };

    let list = document(
        request(
            &router,
            "GET",
            "/api/v1/accounts",
            &root_session,
            None,
            None,
            None,
        )
        .await,
        StatusCode::OK,
    )
    .await;
    for (target, reason) in [
        (root, "cannot_delete_self"),
        (inactive, "last_platform_admin"),
    ] {
        let entry = list["data"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["id"] == target.to_string())
            .unwrap();
        assert_eq!(entry["attributes"]["can_delete"], false);
        assert_eq!(entry["attributes"]["delete_disabled_reason"], reason);
    }
    for (target, status, code) in [
        (root, StatusCode::FORBIDDEN, "cannot_delete_self"),
        (inactive, StatusCode::CONFLICT, "last_platform_admin"),
        (ordinary, StatusCode::NOT_FOUND, "not_found"),
    ] {
        let denied = document(delete(target, &root_session).await, status).await;
        assert_eq!(denied["errors"][0]["code"], code);
    }
    assert_eq!(
        delete(root, &ordinary_session).await.status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        request(
            &router,
            "POST",
            COLLECTION,
            &ordinary_session,
            Some(ORIGIN),
            Some(&ordinary_session.1),
            Some(create)
        )
        .await
        .status(),
        StatusCode::FORBIDDEN
    );
    for (origin, csrf) in [(None, Some(root_session.1.as_str())), (Some(ORIGIN), None)] {
        assert_eq!(
            request(
                &router,
                "POST",
                COLLECTION,
                &root_session,
                origin,
                csrf,
                Some(create)
            )
            .await
            .status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            request(
                &router,
                "DELETE",
                &format!("{COLLECTION}/{inactive}"),
                &root_session,
                origin,
                csrf,
                None
            )
            .await
            .status(),
            StatusCode::FORBIDDEN
        );
    }

    let created = document(
        request(
            &router,
            "POST",
            COLLECTION,
            &root_session,
            Some(ORIGIN),
            Some(&root_session.1),
            Some(create),
        )
        .await,
        StatusCode::CREATED,
    )
    .await;
    let second: Uuid = created["data"]["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(created["data"]["type"], "accounts");
    assert_eq!(
        created["data"]["attributes"],
        fixture["created"]["data"]["attributes"]
    );
    let duplicate = document(
        request(
            &router,
            "POST",
            COLLECTION,
            &root_session,
            Some(ORIGIN),
            Some(&root_session.1),
            Some(create),
        )
        .await,
        StatusCode::CONFLICT,
    )
    .await;
    assert_eq!(duplicate["errors"][0]["code"], "account_username_conflict");
    let second_session = login(&router, &pool, "second-admin").await;
    assert_eq!(
        document(status(second, &root_session, disable).await, StatusCode::OK).await,
        fixture["deleted"]
    );
    assert_eq!(
        request(
            &router,
            "GET",
            "/api/v1/auth/session",
            &second_session,
            None,
            None,
            None
        )
        .await
        .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        super::admin_login_tests::login(&router, &pool, "second-admin", PASSWORD, ORIGIN)
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        status(second, &root_session, &enable).await.status(),
        StatusCode::OK
    );
    assert_eq!(
        request(
            &router,
            "GET",
            "/api/v1/auth/session",
            &second_session,
            None,
            None,
            None
        )
        .await
        .status(),
        StatusCode::UNAUTHORIZED
    );
    let second_session = login(&router, &pool, "second-admin").await;
    assert_eq!(
        delete(second, &second_session).await.status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        document(delete(inactive, &root_session).await, StatusCode::OK).await,
        fixture["deleted"]
    );
    for account in [root, second] {
        sqlx::query(
            "INSERT INTO miniapp_session_families(id,account_id,app_id) VALUES($1,$2,'test-app')",
        )
        .bind(Uuid::new_v4())
        .bind(account)
        .execute(&pool)
        .await
        .unwrap();
    }

    let root_actor = app
        .request_auth
        .authenticate(&root_session.0, SessionKind::AdminBrowser)
        .await
        .unwrap();
    let second_actor = app
        .request_auth
        .authenticate(&second_session.0, SessionKind::AdminBrowser)
        .await
        .unwrap();
    let (root_result, second_result) = tokio::join!(
        app.managed_accounts
            .delete_platform_admin(&root_actor, second),
        app.managed_accounts
            .delete_platform_admin(&second_actor, root),
    );
    let (survivor, removed, survivor_session, removed_session, removed_actor) =
        match (root_result, second_result) {
            (Ok(()), Err(Error::Forbidden)) => {
                (root, second, root_session, second_session, second_actor)
            }
            (Err(Error::Forbidden), Ok(())) => {
                (second, root, second_session, root_session, root_actor)
            }
            results => panic!("unexpected delete results: {results:?}"),
        };
    assert_eq!(
        request(
            &router,
            "GET",
            "/api/v1/accounts",
            &removed_session,
            None,
            None,
            None
        )
        .await
        .status(),
        StatusCode::UNAUTHORIZED
    );
    assert!(matches!(
        app.managed_accounts
            .reset(&removed_actor, survivor, PASSWORD)
            .await,
        Err(Error::Forbidden)
    ));
    assert!(
        matches!(app.request_auth.authenticate(&survivor_session.0, SessionKind::AdminBrowser).await, Ok(actor) if actor.platform_admin)
    );
    assert_eq!(
        delete(removed, &survivor_session).await.status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        super::admin_login_tests::login(&router, &pool, &removed_actor.username, PASSWORD, ORIGIN)
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    let retained: (String, bool, bool, bool, String) = sqlx::query_as("SELECT username,active,platform_admin,password_hash IS NULL,lifecycle_state FROM accounts WHERE id=$1").bind(removed).fetch_one(&pool).await.unwrap();
    assert_eq!(
        retained,
        (
            removed_actor.username,
            false,
            false,
            true,
            "cancelled".into()
        )
    );
    let family_reason: Option<String> = sqlx::query_scalar(
        "SELECT revoke_reason FROM miniapp_session_families WHERE account_id=$1",
    )
    .bind(removed)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(family_reason.as_deref(), Some("platform_admin_deleted"));
    let audit: Vec<(String, Uuid, Uuid)> = sqlx::query_as("SELECT action,actor_id,object_id FROM audit_events WHERE action IN ('platform_admin.create','platform_admin.delete') ORDER BY created_at").fetch_all(&pool).await.unwrap();
    assert_eq!(
        audit,
        [
            ("platform_admin.create".into(), root, second),
            ("platform_admin.delete".into(), root, inactive),
            ("platform_admin.delete".into(), survivor, removed)
        ]
    );

    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
