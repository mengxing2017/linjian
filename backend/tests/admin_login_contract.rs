use axum::{body::to_bytes, response::IntoResponse};
use linjian_api::business::Error;
use serde_json::Value;

#[test]
fn admin_login_request_matches_fixture_without_changing_password_reset() {
    use linjian_api::identity::north::local::{Login, ResetPassword};
    let fixture: Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/admin-login-request.json"
    ))
    .unwrap();
    assert_eq!(fixture["data"]["type"], "sessions");
    let input: Login = serde_json::from_value(fixture["data"]["attributes"].clone()).unwrap();
    assert_eq!(input.username, "operator");
    assert_eq!(input.password, "incorrect-password");
    assert!(
        input
            .captcha_id
            .as_deref()
            .is_some_and(linjian_api::identity::domain::captcha::valid_token)
    );
    assert_eq!(input.captcha_code.as_deref(), Some("A7K9"));
    let reset: ResetPassword =
        serde_json::from_value(serde_json::json!({"username":"", "password":"new-password"}))
            .unwrap();
    assert_eq!(reset.password, "new-password");
}

#[tokio::test]
async fn admin_login_errors_match_shared_jsonapi_fixture() {
    let fixtures: Vec<Value> = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/admin-login-errors.json"
    ))
    .unwrap();
    let errors = [
        Error::CaptchaRequired,
        Error::CaptchaInvalid,
        Error::CaptchaExpired,
        Error::LoginUserNotFound,
        Error::InvalidCredentials,
        Error::LoginAccountUnavailable,
    ];
    assert_eq!(errors.len(), fixtures.len());
    for (error, fixture) in errors.into_iter().zip(fixtures) {
        let response = error.into_response();
        assert_eq!(
            response.status().as_u16(),
            fixture["status"].as_u64().unwrap() as u16
        );
        assert_eq!(
            response.headers()["content-type"],
            "application/vnd.api+json"
        );
        let body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
        assert_eq!(body, fixture["body"]);
    }
}

#[test]
fn admin_login_credentials_preserve_account_eligibility() {
    use linjian_api::identity::domain::LoginAccount;
    let account_id = uuid::Uuid::new_v4();
    for (active, kind, hash) in [
        (false, "ordinary", Some("hash")),
        (true, "simulated", None),
        (true, "ordinary", None),
    ] {
        let account = LoginAccount {
            id: account_id,
            active,
            account_kind: kind.into(),
            password_hash: hash.map(str::to_owned),
        };
        assert!(matches!(
            account.credentials(),
            Err(Error::LoginAccountUnavailable)
        ));
    }
    let account = LoginAccount {
        id: account_id,
        active: true,
        account_kind: "ordinary".into(),
        password_hash: Some("hash".into()),
    };
    assert_eq!(account.credentials().unwrap(), (account_id, "hash".into()));
}
