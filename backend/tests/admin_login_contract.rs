use axum::{body::to_bytes, response::IntoResponse};
use linjian_api::business::Error;
use serde_json::Value;

#[tokio::test]
async fn admin_login_errors_match_shared_jsonapi_fixture() {
    let fixtures: Vec<Value> = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/admin-login-errors.json"
    ))
    .unwrap();
    for (error, fixture) in [
        Error::LoginUserNotFound,
        Error::InvalidCredentials,
        Error::LoginAccountUnavailable,
    ]
    .into_iter()
    .zip(fixtures)
    {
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
