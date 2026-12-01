use linjian_api::{identity::south::adapter::identity_fingerprint::Fingerprint, runtime};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use std::process::Command;

fn startup_with_key(value: Option<&str>, expected_error: &str) {
    let mut command = Command::new(std::env::current_exe().unwrap());
    command
        .args(["--exact", "startup_child", "--nocapture"])
        .env_clear()
        .env("LINJIAN_TEST_FINGERPRINT_EXPECTED_ERROR", expected_error)
        .env("LINJIAN_MEDIA_ROOT", "relative-path");
    if let Some(value) = value {
        command.env("LINJIAN_IDENTITY_FINGERPRINT_KEYS", value);
    }
    let output = command.output().unwrap();
    let diagnostics = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(output.status.success(), "{diagnostics}");
    if let Some(value) = value.filter(|value| !value.is_empty()) {
        assert!(!diagnostics.contains(value));
    }
}

#[test]
fn plain_hex_key_is_accepted_through_process_environment() {
    let key = (0..32)
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    startup_with_key(
        Some(&key),
        "LINJIAN_MEDIA_ROOT must be an absolute directory",
    );
}

#[test]
fn json_key_is_rejected_through_process_environment() {
    let key = serde_json::json!({"v1": "ab".repeat(32)}).to_string();
    startup_with_key(Some(&key), "LINJIAN_IDENTITY_FINGERPRINT_KEYS");
}

#[test]
fn missing_or_empty_key_does_not_fail_startup_validation() {
    for value in [None, Some("")] {
        startup_with_key(value, "LINJIAN_MEDIA_ROOT must be an absolute directory");
    }
}

#[tokio::test]
async fn startup_child() {
    let Ok(expected_error) = std::env::var("LINJIAN_TEST_FINGERPRINT_EXPECTED_ERROR") else {
        return;
    };
    if expected_error.starts_with("LINJIAN_MEDIA_ROOT")
        && std::env::var("LINJIAN_IDENTITY_FINGERPRINT_KEYS").is_ok_and(|value| !value.is_empty())
    {
        let key = Fingerprint::from_env().expect("plain hex key must load from environment");
        assert_eq!(key.sign("startup-test-app", "startup-test-user").len(), 64);
    }
    let pool = PgPoolOptions::new().connect_lazy_with(PgConnectOptions::new());
    pool.close().await;
    let error = runtime::serve(pool, "127.0.0.1:0".parse().unwrap())
        .await
        .unwrap_err();
    assert!(error.to_string().contains(&expected_error), "{error}");
}
