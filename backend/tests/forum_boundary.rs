use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use linjian_api::{bootstrap, http};
use tower::ServiceExt;

#[tokio::test]
async fn configuration_errors_do_not_expose_server_details_in_http_responses() {
    use axum::response::IntoResponse;
    let error = linjian_api::business::Error::Configuration(
        "LINJIAN_SCHOOL_CHANGE_POLICY_FILE at /private/policy.json: read file: permission denied"
            .into(),
    );
    assert!(error.to_string().contains("permission denied"));
    let response = error.into_response();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    let body = to_bytes(response.into_body(), 4096).await.unwrap();
    let text = std::str::from_utf8(&body).unwrap();
    assert!(!text.contains("LINJIAN_"));
    assert!(!text.contains("/private/"));
    assert!(text.contains("unavailable"));
}
#[test]
fn report_input_requires_a_post_and_rejects_unknown_fields() {
    use linjian_api::community::domain::case::ReportInput;
    use serde_json::json;
    for input in [
        json!({"kind":"report","content":"无帖子"}),
        json!({"kind":"report","post_id":uuid::Uuid::nil(),"content":"举报","unknown_field":"value"}),
    ] {
        assert!(serde_json::from_value::<ReportInput>(input).is_err());
    }
}
#[test]
fn publication_preview_requires_complete_context() {
    use linjian_api::content_publication::domain::preview;
    use serde_json::json;
    let current = json!({"id":uuid::Uuid::now_v7(),"school_id":uuid::Uuid::now_v7(),"title":"","content":"正文","images":[],"tags":[],"revision":1,"content_revision":1,"source_projection":"message_v1"});
    assert!(preview(&current).is_ok());
    for key in [
        "school_id",
        "title",
        "content",
        "images",
        "tags",
        "revision",
        "content_revision",
        "source_projection",
    ] {
        let mut incomplete = current.clone();
        incomplete.as_object_mut().unwrap().remove(key);
        assert!(preview(&incomplete).is_err(), "{key}");
    }
}
#[tokio::test]
async fn miniapp_reauthentication_validates_requests_without_a_feature_switch() {
    let pool = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgresql://unused:unused@127.0.0.1:1/unused")
        .unwrap();
    let router = http::app_router(bootstrap::build_application(
        pool,
        bootstrap::Options::local(),
    ));
    let response = router.oneshot(Request::builder()
        .method("POST")
        .uri("/api/v1/auth/miniapp/reauthenticate")
        .header("content-type", "application/vnd.api+json")
        .body(Body::from(serde_json::json!({"data":{"type":"sessions","attributes":{
            "refresh_token":"invalid", "request_key":uuid::Uuid::new_v4(), "code":"fresh-code"
        }}}).to_string())).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(response.headers()["cache-control"], "no-store");
    let body: serde_json::Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(body["errors"][0]["code"], "validation");
}

#[tokio::test]
async fn miniapp_avatar_routes_keep_public_and_private_cache_policies() {
    let pool = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgresql://unused:unused@127.0.0.1:1/unused")
        .unwrap();
    let app = bootstrap::build_application(pool, bootstrap::Options::local());
    let router = linjian_api::miniapp_users::north::remote::router().with_state(app);
    let key = linjian_api::media::default_avatars::key(0).unwrap();
    for (path, cache, status) in [
        (
            format!("/api/v1/miniapp/default-avatar-assets/{key}"),
            "public, max-age=31536000, immutable",
            StatusCode::OK,
        ),
        (
            "/api/v1/miniapp/default-avatars".into(),
            "private, no-store",
            StatusCode::OK,
        ),
        (
            format!("/api/v1/miniapp/avatar-assets/{}", uuid::Uuid::nil()),
            "private, no-store",
            StatusCode::UNAUTHORIZED,
        ),
    ] {
        let response = router
            .clone()
            .oneshot(Request::get(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        assert_eq!(response.headers()["cache-control"], cache);
    }
}
#[tokio::test]
async fn legal_and_onboarding_jsonapi_match_shared_fixtures() {
    use axum::response::IntoResponse;
    use serde_json::Value;
    for source in [
        include_str!("../../api-contract/fixtures/legal-documents-empty.json"),
        include_str!("../../api-contract/fixtures/legal-documents.json"),
        include_str!("../../api-contract/fixtures/legal-document.json"),
        include_str!("../../api-contract/fixtures/onboarding-progress.json"),
        include_str!("../../api-contract/fixtures/onboarding-ready.json"),
    ] {
        let fixture: Value = serde_json::from_str(source).unwrap();
        let kind = fixture["data"]
            .as_array()
            .and_then(|rows| rows.first())
            .unwrap_or(&fixture["data"])["type"]
            .as_str()
            .unwrap_or("legal-documents");
        let restore = |resource: &Value| {
            let mut value = resource["attributes"].clone();
            value["id"] = resource["id"].clone();
            value
        };
        let value = if let Some(rows) = fixture["data"].as_array() {
            Value::Array(rows.iter().map(restore).collect())
        } else {
            restore(&fixture["data"])
        };
        let response = linjian_api::http::jsonapi::resource(kind, value).into_response();
        let actual: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 32768).await.unwrap()).unwrap();
        assert_eq!(actual, fixture);
    }
}
#[tokio::test]
async fn phone_verification_error_matches_the_shared_fixture() {
    use axum::response::IntoResponse;
    let response =
        linjian_api::business::Error::Phone("phone_verification_required").into_response();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let actual: serde_json::Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
    let expected: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/phone-verification-required.json"
    ))
    .unwrap();
    assert_eq!(actual, expected);
}
#[tokio::test]
async fn registration_settings_jsonapi_matches_shared_fixtures() {
    use axum::response::IntoResponse;
    use linjian_api::miniapp_users::domain::registration::{
        RegistrationSettings, RegistrationSettingsInput,
    };
    let expected: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/miniapp-registration-settings.json"
    ))
    .unwrap();
    let value: RegistrationSettings =
        serde_json::from_value(expected["data"]["attributes"].clone()).unwrap();
    let response =
        linjian_api::http::jsonapi::singleton("miniapp-registration-settings", "current", value)
            .into_response();
    let actual: serde_json::Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(actual, expected);
    let input: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/miniapp-registration-settings-input.json"
    ))
    .unwrap();
    let value: RegistrationSettingsInput =
        serde_json::from_value(input["data"]["attributes"].clone()).unwrap();
    assert_eq!(value.validate().unwrap(), "校园用户");
    assert!(
        serde_json::from_value::<RegistrationSettingsInput>(
            serde_json::json!({"nickname_prefix":"用户","revision":0,"owner_id":"other"})
        )
        .is_err()
    );
}
#[tokio::test]
async fn blocked_words_jsonapi_matches_shared_fixture() {
    use axum::response::IntoResponse;
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/blocked-words.json"
    ))
    .unwrap();
    let mut catalog = fixture["data"]["attributes"].clone();
    catalog["id"] = fixture["data"]["id"].clone();
    let response =
        linjian_api::http::jsonapi::resource("blocked-word-catalog", catalog).into_response();
    let actual: serde_json::Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(actual, fixture);
}
#[test]
fn site_settings_fixtures_match_rust_contract() {
    use linjian_api::site::domain::{AdminSiteSettings, PublicSiteSettings, SiteSettingsInput};
    for contents in [
        include_str!("../../api-contract/fixtures/site-settings-public-empty.json"),
        include_str!("../../api-contract/fixtures/site-settings-public.json"),
        include_str!("../../api-contract/fixtures/site-settings-public-branded.json"),
    ] {
        let attrs: serde_json::Value = serde_json::from_str(contents).unwrap();
        let attributes = attrs["data"]["attributes"].clone();
        let public: PublicSiteSettings = serde_json::from_value(attributes.clone()).unwrap();
        assert_eq!(serde_json::to_value(public).unwrap(), attributes);
    }
    let admin: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/site-settings-admin.json"
    ))
    .unwrap();
    let attributes = admin["data"]["attributes"].clone();
    let value: AdminSiteSettings = serde_json::from_value(attributes.clone()).unwrap();
    assert_eq!(serde_json::to_value(value).unwrap(), attributes);
    let input: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/site-settings-input.json"
    ))
    .unwrap();
    let attributes = input["data"]["attributes"].clone();
    let value = SiteSettingsInput::parse(attributes).unwrap();
    assert_eq!(value.revision, 3);
    assert_eq!(
        value.normalize(2026).unwrap().copyright_owner.as_deref(),
        Some("示例运营主体")
    );
}

#[tokio::test]
async fn session_cookie_is_isolated_and_system_identifies_linjian() {
    let pool = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgresql://unused:unused@127.0.0.1:1/unused")
        .unwrap();
    let router = http::app_router(bootstrap::build_application(
        pool,
        bootstrap::Options::local(),
    ));
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/auth/session")
                .header("Cookie", "wekeeper_session=old-token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let response = router
        .oneshot(
            Request::builder()
                .uri("/api/v1/system")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let doc: serde_json::Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(doc["data"]["attributes"]["application"], "linjian");
}

#[tokio::test]
async fn browser_login_and_miniapp_login_have_distinct_source_rules() {
    let pool = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgresql://unused:unused@127.0.0.1:1/unused")
        .unwrap();
    let endpoints = linjian_api::config::origins::PublicEndpoints::parse(
        |key| match key {
            "LINJIAN_ADMIN_WEB_ORIGIN" => Some("https://admin.example.com".into()),
            "LINJIAN_OFFICIAL_ACCOUNT_WEB_ORIGIN" => Some("https://m.example.com".into()),
            "LINJIAN_BROWSER_ORIGINS" => {
                Some(r#"["https://admin.example.com","https://m.example.com"]"#.into())
            }
            _ => None,
        },
        false,
    )
    .unwrap();
    let router = http::app_router(bootstrap::build_application(
        pool,
        bootstrap::Options {
            http_admission: Default::default(),
            http_queues: Default::default(),
            admin_captcha: Default::default(),
            endpoints,
            insecure_local_auth: false,
            statistics: Default::default(),
            school_changes: Default::default(),
            post_read_cache: Default::default(),
            files: Default::default(),
        },
    ));
    for path in [
        "/api/v1/auth/sessions",
        "/api/v1/auth/miniapp/onboarding",
        "/api/v1/auth/admin-login-captchas",
    ] {
        let body = if path.ends_with("admin-login-captchas") {
            r#"{"data":{"type":"admin-login-captchas","attributes":{}}}"#
        } else if path.ends_with("onboarding") {
            r#"{"data":{"type":"onboarding","attributes":{"code":"unused"}}}"#
        } else {
            r#"{"data":{"type":"sessions","attributes":{"username":"unused","password":"unused"}}}"#
        };
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(path)
                    .header("Content-Type", "application/vnd.api+json")
                    .header("Origin", "https://m.example.com")
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        // Reject the trusted H5 source before any database or upstream access.
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert!(!response.headers().contains_key("set-cookie"));
    }
}

#[tokio::test]
async fn post_review_jsonapi_matches_shared_fixture() {
    use axum::response::IntoResponse;
    use linjian_api::{community::domain::review::PostReview, content_publication::domain::Retry};
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../api-contract/fixtures/post-review.json")).unwrap();
    let mut attributes = fixture["data"]["attributes"].clone();
    attributes["id"] = fixture["data"]["id"].clone();
    let preview: PostReview = serde_json::from_value(attributes).unwrap();
    let response =
        linjian_api::http::jsonapi::singleton("post-reviews", preview.id, preview).into_response();
    let doc: serde_json::Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(doc, fixture);
    for raw in [
        include_str!("../../api-contract/fixtures/post-review-human.json"),
        include_str!("../../api-contract/fixtures/post-review-automatic.json"),
    ] {
        let fixture: serde_json::Value = serde_json::from_str(raw).unwrap();
        let mut attributes = fixture["data"]["attributes"].clone();
        attributes["id"] = fixture["data"]["id"].clone();
        let review: PostReview = serde_json::from_value(attributes).unwrap();
        let response = linjian_api::http::jsonapi::singleton("post-reviews", review.id, review)
            .into_response();
        let document: serde_json::Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
        assert_eq!(document, fixture);
    }
    let decision: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/post-review-decision-input.json"
    ))
    .unwrap();
    let input: linjian_api::business::Decision =
        serde_json::from_value(decision["data"]["attributes"].clone()).unwrap();
    assert_eq!(
        input.review_digest.as_deref(),
        Some("review-fixture-digest")
    );
    assert!(
        serde_json::from_value::<linjian_api::business::Decision>(
            serde_json::json!({"revision":2,"decision":"approved","source_preview_digest":"old"})
        )
        .is_err()
    );
    let retry: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/source-preparation-retry-input.json"
    ))
    .unwrap();
    let input: Retry = serde_json::from_value(retry["data"]["attributes"].clone()).unwrap();
    assert_eq!(input.revision, 3);
    assert!(!input.reason.is_empty());
}

#[tokio::test]
async fn miniapp_user_contract_is_separate_from_backend_accounts() {
    use axum::response::IntoResponse;
    use linjian_api::miniapp_users::domain::{
        MobileInput, ProfileInput, SchoolInput, StatusInput, UserView,
    };
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/miniapp-user.json"
    ))
    .unwrap();
    let mut attrs = fixture["data"]["attributes"].clone();
    attrs["id"] = fixture["data"]["id"].clone();
    let user: UserView = serde_json::from_value(attrs).unwrap();
    let response = linjian_api::http::jsonapi::resource("miniapp-users", user).into_response();
    let actual: serde_json::Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!(actual, fixture);
    let status: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/miniapp-user-status-input.json"
    ))
    .unwrap();
    assert!(serde_json::from_value::<StatusInput>(status["data"]["attributes"].clone()).is_ok());
    let profile: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/miniapp-user-profile-input.json"
    ))
    .unwrap();
    assert!(serde_json::from_value::<ProfileInput>(profile["data"]["attributes"].clone()).is_ok());
    let mobile: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/miniapp-user-mobile-input.json"
    ))
    .unwrap();
    assert!(serde_json::from_value::<MobileInput>(mobile["data"]["attributes"].clone()).is_ok());
    let school: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/miniapp-user-school-input.json"
    ))
    .unwrap();
    assert!(serde_json::from_value::<SchoolInput>(school["data"]["attributes"].clone()).is_ok());
}

#[tokio::test]
async fn school_profile_fixture_matches_rust_and_excludes_active() {
    use axum::response::IntoResponse;
    use linjian_api::schools::domain::profile::{SchoolInput, SchoolView};
    let expected: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/school-profile.json"
    ))
    .unwrap();
    let mut attributes = expected["data"]["attributes"].clone();
    attributes["id"] = expected["data"]["id"].clone();
    let school: SchoolView = serde_json::from_value(attributes).unwrap();
    assert!(school.directory().get("config").is_none());
    let response = linjian_api::http::jsonapi::resource("schools", school).into_response();
    let actual: serde_json::Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 16384).await.unwrap()).unwrap();
    assert_eq!(actual, expected);
    for fixture in [
        include_str!("../../api-contract/fixtures/school-profile-input.json"),
        include_str!("../../api-contract/fixtures/school-profile-create-input.json"),
    ] {
        let input: serde_json::Value = serde_json::from_str(fixture).unwrap();
        SchoolInput::parse(input["data"]["attributes"].clone())
            .unwrap()
            .validate()
            .unwrap();
    }
}

#[test]
fn school_profiles_reject_null_coordinates() {
    use linjian_api::schools::domain::profile::SchoolView;
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/school-profile.json"
    ))
    .unwrap();
    for key in ["latitude", "longitude"] {
        let mut attributes = fixture["data"]["attributes"].clone();
        attributes["id"] = fixture["data"]["id"].clone();
        attributes[key] = serde_json::Value::Null;
        assert!(serde_json::from_value::<SchoolView>(attributes).is_err());
    }
}

#[tokio::test]
async fn case_jsonapi_matches_shared_fixtures_and_rejects_spoofed_handling() {
    use axum::response::IntoResponse;
    use linjian_api::community::domain::case::{CaseManagementView, ResolveCaseInput};
    use serde_json::json;
    for raw in [
        include_str!("../../api-contract/fixtures/case-open.json"),
        include_str!("../../api-contract/fixtures/case-resolved.json"),
        include_str!("../../api-contract/fixtures/case-dismissed.json"),
        include_str!("../../api-contract/fixtures/case-feedback.json"),
    ] {
        let fixture: serde_json::Value = serde_json::from_str(raw).unwrap();
        let mut attributes = fixture["data"]["attributes"].clone();
        attributes["id"] = fixture["data"]["id"].clone();
        let case: CaseManagementView = serde_json::from_value(attributes).unwrap();
        let response =
            linjian_api::http::jsonapi::singleton("cases", case.record.id, case).into_response();
        let document: serde_json::Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
        assert_eq!(document, fixture);
    }
    let input = json!({"revision":1,"state":"resolved","resolution":" 已处理 "});
    let mut valid: ResolveCaseInput = serde_json::from_value(input.clone()).unwrap();
    valid.validate().unwrap();
    assert_eq!(valid.resolution, "已处理");
    for key in ["handled_at", "handled_by", "reporter_name", "school_name"] {
        let mut spoofed = input.clone();
        spoofed[key] = json!("forged");
        assert!(serde_json::from_value::<ResolveCaseInput>(spoofed).is_err());
    }
    for invalid in [
        json!({"revision":0,"state":"resolved","resolution":"已处理"}),
        json!({"revision":1,"state":"open","resolution":"已处理"}),
        json!({"revision":1,"state":"dismissed","resolution":" "}),
        json!({"revision":1,"state":"resolved","resolution":"a".repeat(2001)}),
    ] {
        assert!(
            serde_json::from_value::<ResolveCaseInput>(invalid)
                .unwrap()
                .validate()
                .is_err()
        );
    }
}

#[tokio::test]
async fn post_management_and_import_shared_fixtures() {
    use axum::response::IntoResponse;
    use linjian_api::community::domain::{
        post_import::PostImportPreview,
        post_management::{PostManagementView, ReorderPostsInput},
        review::PostReview,
    };
    for raw in [
        include_str!("../../api-contract/fixtures/post-management.json"),
        include_str!("../../api-contract/fixtures/post-management-hidden.json"),
        include_str!("../../api-contract/fixtures/post-management-offline.json"),
    ] {
        let fixture: serde_json::Value = serde_json::from_str(raw).unwrap();
        let mut attrs = fixture["data"]["attributes"].clone();
        let cover = attrs
            .as_object_mut()
            .unwrap()
            .remove("cover_image")
            .unwrap();
        let cover_image = cover.as_str().map(str::to_owned);
        attrs["id"] = fixture["data"]["id"].clone();
        let created_via = serde_json::from_value(
            attrs
                .as_object_mut()
                .unwrap()
                .remove("created_via")
                .unwrap(),
        )
        .unwrap();
        let author_kind = serde_json::from_value(
            attrs
                .as_object_mut()
                .unwrap()
                .remove("author_kind")
                .unwrap(),
        )
        .unwrap();
        let seed_batch_id = serde_json::from_value(
            attrs
                .as_object_mut()
                .unwrap()
                .remove("seed_batch_id")
                .unwrap(),
        )
        .unwrap();
        let created_by =
            serde_json::from_value(attrs.as_object_mut().unwrap().remove("created_by").unwrap())
                .unwrap();
        let display_published_at = serde_json::from_value(
            attrs
                .as_object_mut()
                .unwrap()
                .remove("display_published_at")
                .unwrap(),
        )
        .unwrap();
        attrs.as_object_mut().unwrap().remove("source_summary");
        let admin_author_only = attrs
            .as_object_mut()
            .unwrap()
            .remove("admin_author_only")
            .unwrap()
            .as_bool()
            .unwrap();
        let post: PostReview = serde_json::from_value(attrs).unwrap();
        let response = linjian_api::http::jsonapi::resource(
            "post-management",
            PostManagementView {
                admin_author_only,
                created_via,
                author_kind,
                seed_batch_id,
                created_by,
                display_published_at,
                post,
                cover_image,
                source_summary: None,
            },
        )
        .into_response();
        let doc: serde_json::Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
        assert_eq!(doc, fixture);
    }
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/post-order-input.json"
    ))
    .unwrap();
    let input: ReorderPostsInput =
        serde_json::from_value(fixture["data"]["attributes"].clone()).unwrap();
    input.validate().unwrap();
    for raw in [
        include_str!("../../api-contract/fixtures/post-import-preview.json"),
        include_str!("../../api-contract/fixtures/post-import-result.json"),
    ] {
        let fixture: serde_json::Value = serde_json::from_str(raw).unwrap();
        let mut attrs = fixture["data"]["attributes"].clone();
        attrs["id"] = fixture["data"]["id"].clone();
        let job: PostImportPreview = serde_json::from_value(attrs).unwrap();
        let response = linjian_api::http::jsonapi::resource("post-imports", job).into_response();
        let doc: serde_json::Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
        assert_eq!(doc, fixture);
    }
}

#[test]
fn comment_visibility_contract_keeps_moderation_separate() {
    use linjian_api::community::domain::SetCommentVisibility;
    use serde_json::json;
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/comment-visibility-input.json"
    ))
    .unwrap();
    let attrs = fixture["data"]["attributes"].clone();
    let input: SetCommentVisibility = serde_json::from_value(attrs.clone()).unwrap();
    assert_eq!(serde_json::to_value(input).unwrap(), attrs);
    for invalid in [
        json!({"revision":1,"visibility":"deleted"}),
        json!({"revision":1,"visibility":"normal"}),
        json!({"revision":1,"visibility":"hidden","audit_status":"approved"}),
    ] {
        assert!(serde_json::from_value::<SetCommentVisibility>(invalid).is_err());
    }
}
#[tokio::test]
async fn hot_posts_jsonapi_matches_shared_success_and_empty_fixtures() {
    use axum::response::IntoResponse;
    use linjian_api::community::domain::hot_posts::{HotPostSummary, HotPostsMeta};
    for source in [
        include_str!("../../api-contract/fixtures/hot-posts.json"),
        include_str!("../../api-contract/fixtures/hot-posts-empty.json"),
    ] {
        let fixture: serde_json::Value = serde_json::from_str(source).unwrap();
        let items: Vec<HotPostSummary> = fixture["data"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| {
                let mut value = item["attributes"].clone();
                value["id"] = item["id"].clone();
                serde_json::from_value(value).unwrap()
            })
            .collect();
        let meta: HotPostsMeta = serde_json::from_value(fixture["meta"].clone()).unwrap();
        let response = linjian_api::http::jsonapi::resource("hot-posts", items)
            .meta(serde_json::to_value(meta).unwrap())
            .into_response();
        let actual: serde_json::Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap()).unwrap();
        assert_eq!(actual, fixture);
    }
}

#[tokio::test]
async fn notification_query_serialization_matches_shared_fixtures() {
    use axum::{body::to_bytes, response::IntoResponse};
    use linjian_api::business::Page;
    use serde_json::{Value, json};

    let row = |id: &str,
               kind: &str,
               object_id: Value,
               target_post_id: Value,
               created_at: &str,
               read_at: Value| {
        json!({
            "id": format!("00000000-0000-4000-8000-0000000000{id}"),
            "school_id": "00000000-0000-4000-8000-000000000001",
            "account_id": "00000000-0000-4000-8000-000000000002",
            "kind": kind, "object_id": object_id, "target_post_id": target_post_id,
            "target_comment_id": if kind == "comment" { object_id.clone() } else { Value::Null },
            "created_at": created_at, "read_at": read_at
        })
    };
    let object = json!("00000000-0000-4000-8000-000000000003");
    let created = "2026-11-24T02:30:00Z";
    for (rows, page, fixture) in [
        (
            vec![
                row(
                    "11",
                    "like",
                    object.clone(),
                    object.clone(),
                    created,
                    Value::Null,
                ),
                row(
                    "12",
                    "future",
                    Value::Null,
                    Value::Null,
                    "2026-11-23T02:30:00Z",
                    json!("2026-11-23T03:00:00Z"),
                ),
            ],
            Page {
                page_size: Some(20),
                ..Default::default()
            },
            include_str!("../../api-contract/fixtures/notifications-all.json"),
        ),
        (
            vec![
                row(
                    "13",
                    "comment",
                    json!("00000000-0000-4000-8000-000000000004"),
                    object.clone(),
                    created,
                    Value::Null,
                ),
                row(
                    "15",
                    "comment",
                    json!("00000000-0000-4000-8000-000000000004"),
                    object.clone(),
                    created,
                    Value::Null,
                ),
            ],
            Page {
                page: Some(2),
                page_size: Some(1),
                ..Default::default()
            },
            include_str!("../../api-contract/fixtures/notifications-comment.json"),
        ),
        (
            vec![row(
                "14",
                "moderation",
                object.clone(),
                Value::Null,
                created,
                Value::Null,
            )],
            Page {
                page_size: Some(20),
                ..Default::default()
            },
            include_str!("../../api-contract/fixtures/notifications-moderation.json"),
        ),
        (
            vec![],
            Page {
                page_size: Some(20),
                ..Default::default()
            },
            include_str!("../../api-contract/fixtures/notifications-empty.json"),
        ),
    ] {
        let response =
            linjian_api::http::jsonapi::collection("notifications", rows, &page).into_response();
        let document: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 100_000).await.unwrap())
                .unwrap();
        assert_eq!(document, serde_json::from_str::<Value>(fixture).unwrap());
    }
}

#[tokio::test]
async fn cancellation_write_endpoints_require_login_before_wechat_or_database_access() {
    let pool = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgresql://unused:unused@127.0.0.1:1/unused")
        .unwrap();
    let router = http::app_router(bootstrap::build_application(
        pool,
        bootstrap::Options::local(),
    ));
    for (path, kind, attributes) in [
        (
            "/api/v1/auth/miniapp/cancellation-challenges",
            "cancellation-challenges",
            serde_json::json!({"code":"fresh-wechat-code"}),
        ),
        (
            "/api/v1/auth/miniapp/account-cancellations",
            "account-cancellations",
            serde_json::json!({"challenge":"ab".repeat(32),"request_key":uuid::Uuid::new_v4(),"confirmation_text":"确认注销","notice_version":"linjian-cancellation-v1"}),
        ),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::post(path)
                    .header("content-type", "application/vnd.api+json")
                    .body(Body::from(
                        serde_json::json!({"data":{"type":kind,"attributes":attributes}})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        let document: serde_json::Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 8192).await.unwrap()).unwrap();
        assert_eq!(document["errors"][0]["code"], "unauthorized");
    }
}
