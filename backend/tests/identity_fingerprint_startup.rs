use linjian_api::{identity::south::adapter::identity_fingerprint::Fingerprint, runtime};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use std::process::Command;

fn startup_with_key(value: Option<&str>, expected_error: &str) {
    let settings = value
        .map(|value| vec![("LINJIAN_IDENTITY_FINGERPRINT_KEYS", value)])
        .unwrap_or_default();
    startup_with_settings(&settings, expected_error);
}

fn startup_with_settings(settings: &[(&str, &str)], expected_error: &str) {
    let mut command = Command::new(std::env::current_exe().unwrap());
    command
        .args(["--exact", "startup_child", "--nocapture"])
        .env_clear()
        .env("LINJIAN_TEST_FINGERPRINT_EXPECTED_ERROR", expected_error)
        .env("LINJIAN_MEDIA_ROOT", "relative-path");
    for (name, value) in settings {
        command.env(name, value);
    }
    let output = command.output().unwrap();
    let diagnostics = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(output.status.success(), "{diagnostics}");
    for (name, value) in settings {
        if (name.ends_with("KEYS") || name.ends_with("SECRET")) && !value.is_empty() {
            assert!(!diagnostics.contains(*value));
        }
    }
}

#[test]
fn startup_errors_name_the_invalid_variable_without_echoing_values() {
    for (name, value) in [
        ("LINJIAN_MINIAPP_PREPARATION_CONCURRENCY", "not-an-integer"),
        ("LINJIAN_MINIAPP_PREPARATION_CONCURRENCY", "0"),
        ("LINJIAN_MINIAPP_SOURCE_ENABLED", "yes"),
        ("LINJIAN_INSECURE_LOCAL_AUTH", "yes"),
        ("LINJIAN_MINIAPP_SHORT_LINK_PERMANENT", "yes"),
        ("LINJIAN_MINIAPP_URL_LINK_DAYS", "not-an-integer"),
        (
            "LINJIAN_MINIAPP_LINK_MIN_REMAINING_SECONDS",
            "not-an-integer",
        ),
        ("LINJIAN_MINIAPP_LINK_TYPE", "unsupported"),
        ("LINJIAN_WEKEEPER_ORIGIN", "not-an-origin"),
    ] {
        startup_with_settings(&[(name, value)], name);
    }
    let source = [
        ("LINJIAN_WEKEEPER_ORIGIN", "https://keeper.example.com"),
        ("LINJIAN_WEKEEPER_KEY_ID", "test-key"),
        ("LINJIAN_WEKEEPER_SECRET", "invalid-test-secret"),
    ];
    startup_with_settings(
        &source,
        "LINJIAN_WEKEEPER_SECRET must be unpadded base64url",
    );
}

#[test]
fn policy_storage_and_statistics_errors_survive_application_initialization() {
    let root =
        std::env::temp_dir().join(format!("linjian-startup-config-{}", uuid::Uuid::new_v4()));
    let root_value = root.to_str().unwrap();
    let missing_policy = root.join("missing-policy.json");
    startup_with_settings(
        &[
            ("LINJIAN_MEDIA_ROOT", root_value),
            (
                "LINJIAN_SCHOOL_CHANGE_POLICY_FILE",
                missing_policy.to_str().unwrap(),
            ),
        ],
        "read file",
    );
    startup_with_settings(
        &[
            ("LINJIAN_MEDIA_ROOT", root_value),
            ("LINJIAN_STATISTICS_BATCH_SIZE", "0"),
        ],
        "LINJIAN_STATISTICS_BATCH_SIZE must be between",
    );
    let private = root.join(".school-change-documents");
    std::fs::create_dir_all(&private).unwrap();
    let marker = private.join(".linjian-school-change-key");
    std::fs::write(&marker, "damaged-test-key").unwrap();
    startup_with_settings(
        &[("LINJIAN_MEDIA_ROOT", root_value)],
        "validate digest key file",
    );
    assert_eq!(
        std::fs::read_to_string(&marker).unwrap(),
        "damaged-test-key"
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn non_unicode_fingerprint_configuration_is_not_silently_ignored() {
    use std::os::unix::ffi::OsStringExt;
    let output = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "startup_child", "--nocapture"])
        .env_clear()
        .env(
            "LINJIAN_TEST_FINGERPRINT_EXPECTED_ERROR",
            "LINJIAN_IDENTITY_FINGERPRINT_KEYS must be valid Unicode",
        )
        .env(
            "LINJIAN_IDENTITY_FINGERPRINT_KEYS",
            std::ffi::OsString::from_vec(vec![0xff]),
        )
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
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
