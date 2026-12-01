use super::*;

#[test]
fn file_errors_report_path_operation_and_location_without_secret_values() {
    let path = std::env::temp_dir().join(format!("linjian-policy-{}.json", uuid::Uuid::new_v4()));
    let error = Policy::from_file(&path).unwrap_err().to_string();
    assert!(error.contains("LINJIAN_SCHOOL_CHANGE_POLICY_FILE"));
    assert!(error.contains(&path.display().to_string()));
    assert!(error.contains("read file"));
    for content in [
        "{\"digest_key\":\"private-test-material\",",
        "{\"version\":\"private-test-material\"}",
    ] {
        std::fs::write(&path, content).unwrap();
        let error = Policy::from_file(&path).unwrap_err().to_string();
        assert!(error.contains("invalid policy JSON"));
        assert!(error.contains("line"));
        assert!(error.contains("column"));
        assert!(!error.contains("private-test-material"));
    }
    let policy = Policy::defaults(std::env::temp_dir(), "short-secret".into());
    std::fs::write(&path, serde_json::to_vec(&policy).unwrap()).unwrap();
    let error = Policy::from_file(&path).unwrap_err().to_string();
    assert!(error.contains("digest_key"));
    assert!(error.contains("32"));
    assert!(!error.contains("short-secret"));
    std::fs::remove_file(path).unwrap();
}
