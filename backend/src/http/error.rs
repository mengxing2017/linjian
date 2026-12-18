use crate::business::Error;
use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use cairnkit_jsonapi::api::{JSON_API_MEDIA_TYPE, Meta, error_document};

#[derive(Clone)]
struct ErrorCode(String);

#[derive(Clone)]
pub(super) struct ResourceOverload;

/// Observe final failures outside admission and response normalization, including
/// early rejections. Log static routes only; never log credentials or payloads.
pub async fn log_errors(request: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let method = request.method().clone();
    let route = request
        .extensions()
        .get::<axum::extract::MatchedPath>()
        .map(|path| path.as_str().to_owned())
        .unwrap_or_else(|| "unmatched".into());
    let request_id = request
        .headers()
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("missing")
        .to_owned();
    let started = std::time::Instant::now();
    let response = next.run(request).await;
    let status = response.status().as_u16();
    let code = response
        .extensions()
        .get::<ErrorCode>()
        .map(|code| code.0.as_str())
        .unwrap_or("http_error");
    let elapsed_ms = started.elapsed().as_millis() as u64;
    if response.status().is_client_error() || response.status().is_server_error() {
        metrics::counter!("linjian_http_errors_total", "route" => route.clone(), "status" => status.to_string()).increment(1);
    }
    if response.status().is_server_error() {
        tracing::error!(%method, route, request_id, status, code, elapsed_ms, "HTTP request failed");
    } else if response.status().is_client_error()
        && response.extensions().get::<ResourceOverload>().is_none()
    {
        tracing::warn!(%method, route, request_id, status, code, elapsed_ms, "HTTP request rejected");
    }
    response
}

/// Map application policy to Cairnkit's shared JSON:API document model.
pub fn response(status: StatusCode, code: &str, detail: &str) -> Response {
    response_with_meta(status, code, detail, None)
}

fn response_with_meta(
    status: StatusCode,
    code: &str,
    detail: &str,
    meta: Option<Meta>,
) -> Response {
    let mut response = (
        status,
        [(axum::http::header::CONTENT_TYPE, JSON_API_MEDIA_TYPE)],
        Json(error_document(
            status.as_u16(),
            code,
            status.canonical_reason().unwrap_or("HTTP Error").to_owned(),
            detail.to_owned(),
            meta,
        )),
    )
        .into_response();
    response.extensions_mut().insert(ErrorCode(code.to_owned()));
    response
}

/// Normalize Axum's extractor, body-limit and method rejections through the same
/// document builder. Never reflect raw rejection bodies or credentials to users.
pub async fn normalize_errors(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    let api = request.uri().path().starts_with("/api/");
    let result = next.run(request).await;
    let status = result.status();
    if !api
        || !(status.is_client_error() || status.is_server_error())
        || result
            .headers()
            .get(axum::http::header::CONTENT_TYPE)
            .is_some_and(|v| v == JSON_API_MEDIA_TYPE)
    {
        return result;
    }
    let (code, detail) = match status {
        StatusCode::BAD_REQUEST => ("invalid_request", "请求参数或 JSON 格式不合法"),
        StatusCode::UNPROCESSABLE_ENTITY => ("validation", "请求字段类型错误或缺少必填字段"),
        StatusCode::METHOD_NOT_ALLOWED => ("method_not_allowed", "此接口不支持该请求方式"),
        StatusCode::PAYLOAD_TOO_LARGE => ("payload_too_large", "请求内容超过允许大小"),
        StatusCode::UNSUPPORTED_MEDIA_TYPE => {
            ("unsupported_media_type", "请使用接口要求的 Content-Type")
        }
        StatusCode::NOT_FOUND => ("not_found", "接口不存在"),
        _ => ("http_error", "服务暂时不可用"),
    };
    let (mut parts, _) = result.into_parts();
    let normalized = response(status, code, detail);
    parts.headers.remove(axum::http::header::CONTENT_LENGTH);
    parts.headers.insert(
        axum::http::header::CONTENT_TYPE,
        axum::http::HeaderValue::from_static(JSON_API_MEDIA_TYPE),
    );
    parts.extensions.insert(ErrorCode(code.to_owned()));
    Response::from_parts(parts, normalized.into_body())
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let meta = match &self {
            Self::MiniappBannedUntil(expiry) => Some(Meta::from([(
                "ban_expires_at".into(),
                expiry.to_rfc3339().into(),
            )])),
            _ => None,
        };
        let resource_overload = matches!(&self, Self::ResourceLimited);
        let retry_after = match &self {
            Self::CaptchaRateLimited(seconds) => Some(*seconds),
            Self::RateLimited | Self::ResourceLimited => Some(1),
            Self::DirectMessage("message_rate_limited") => Some(60),
            _ => None,
        };
        let (status, code, message) = match self {
            Self::CaptchaRequired => (
                StatusCode::UNPROCESSABLE_ENTITY,
                "captcha_required",
                "请填写验证码".into(),
            ),
            Self::CaptchaInvalid => (
                StatusCode::UNPROCESSABLE_ENTITY,
                "captcha_invalid",
                "验证码错误或已失效，请重新输入".into(),
            ),
            Self::CaptchaExpired => (
                StatusCode::UNPROCESSABLE_ENTITY,
                "captcha_expired",
                "验证码已过期，请重新输入".into(),
            ),
            Self::CaptchaRateLimited(_) => (
                StatusCode::TOO_MANY_REQUESTS,
                "rate_limited",
                "请求过于频繁，请稍后重试".into(),
            ),
            Self::LoginUserNotFound => (
                StatusCode::UNAUTHORIZED,
                "user_not_found",
                "用户不存在".into(),
            ),
            Self::InvalidCredentials => (
                StatusCode::UNAUTHORIZED,
                "invalid_credentials",
                "用户名或密码错误".into(),
            ),
            Self::LoginAccountUnavailable => (
                StatusCode::FORBIDDEN,
                "account_unavailable",
                "该账号无法登录，请联系管理员".into(),
            ),
            Self::SessionExpired => (
                StatusCode::UNAUTHORIZED,
                "session_expired",
                "登录凭据已到期".into(),
            ),
            Self::SessionRevoked => (
                StatusCode::UNAUTHORIZED,
                "session_revoked",
                "登录已撤销，请重新登录".into(),
            ),
            Self::RefreshExpired => (
                StatusCode::UNAUTHORIZED,
                "refresh_expired",
                "登录恢复期限已到期，请重新登录".into(),
            ),
            Self::RefreshReused => (
                StatusCode::UNAUTHORIZED,
                "refresh_reused",
                "登录凭据异常，请重新登录".into(),
            ),
            Self::Unauthorized => (
                StatusCode::UNAUTHORIZED,
                "unauthorized",
                "请重新登录".into(),
            ),
            Self::MiniappBanned | Self::MiniappBannedUntil(_) => (
                StatusCode::FORBIDDEN,
                "miniapp_user_banned",
                "账号已封禁，请联系学校管理员".into(),
            ),
            Self::SchoolUnavailable => (
                StatusCode::NOT_FOUND,
                "school_unavailable",
                "学校暂不可用，请联系管理员".into(),
            ),
            Self::Forbidden => (StatusCode::FORBIDDEN, "forbidden", "没有操作权限".into()),
            Self::ProfileLikesPrivate => (
                StatusCode::FORBIDDEN,
                "profile_likes_private",
                "赞同列表仅本人可见".into(),
            ),
            Self::NotFound => (StatusCode::NOT_FOUND, "not_found", "记录不存在".into()),
            Self::PostAdminHidden => (
                StatusCode::NOT_FOUND,
                "post_admin_hidden",
                "该帖子已隐藏".into(),
            ),
            Self::RateLimited | Self::ResourceLimited => (
                StatusCode::TOO_MANY_REQUESTS,
                "rate_limited",
                "请求过于频繁，请稍后重试".into(),
            ),
            Self::DirectMessage(code) => (
                match code {
                    "invalid_text" => StatusCode::UNPROCESSABLE_ENTITY,
                    "idempotency_conflict" | "direct_messages_disabled" => StatusCode::CONFLICT,
                    "message_expired" => StatusCode::GONE,
                    "message_rate_limited" => StatusCode::TOO_MANY_REQUESTS,
                    _ => StatusCode::FORBIDDEN,
                },
                code,
                match code {
                    "mutual_follow_required" => "互相关注后才可发送私信",
                    "invalid_text" => "私信须为 1–1000 个 Unicode 码点的纯文字",
                    "idempotency_conflict" => "发送标识已用于不同正文，请核对发送结果",
                    "message_expired" => "该消息正文已按保留规则清理",
                    "message_rate_limited" => "发送过于频繁，请稍后重试",
                    "direct_messages_disabled" => "私信功能已关闭",
                    _ => "当前无法发送私信",
                }
                .into(),
            ),
            Self::Conflict => (
                StatusCode::CONFLICT,
                "conflict",
                "内容已变化，请刷新后重试".into(),
            ),
            Self::CannotDeleteSelf => (
                StatusCode::FORBIDDEN,
                "cannot_delete_self",
                "不能删除自己的管理员账号".into(),
            ),
            Self::CannotChangeOwnAccountStatus => (
                StatusCode::FORBIDDEN,
                "cannot_change_own_account_status",
                "不能启用或停用自己的管理员账号".into(),
            ),
            Self::LastPlatformAdmin => (
                StatusCode::CONFLICT,
                "last_platform_admin",
                "平台至少需要保留一位有效管理员".into(),
            ),
            Self::AccountUsernameConflict => (
                StatusCode::CONFLICT,
                "account_username_conflict",
                "该账号名已被占用".into(),
            ),
            Self::BannerLimitExceeded => (
                StatusCode::CONFLICT,
                "banner_limit_exceeded",
                "当前范围最多配置 9 条首页广告，请先删除不再使用的广告".into(),
            ),
            Self::HotRankingConflict(ids) => (
                StatusCode::CONFLICT,
                "hot_ranking_capacity_conflict",
                format!(
                    "推荐时间重叠或超出名额，冲突记录：{}",
                    ids.iter()
                        .map(ToString::to_string)
                        .collect::<Vec<_>>()
                        .join("、")
                ),
            ),
            Self::HotRankingPostUnavailable => (
                StatusCode::UNPROCESSABLE_ENTITY,
                "hot_ranking_post_unavailable",
                "帖子当前不符合本校公开推荐条件".into(),
            ),
            Self::Phone(code) => (
                match code {
                    "phone_verification_required" => StatusCode::FORBIDDEN,
                    "phone_binding_conflict" | "phone_binding_result_uncertain" => {
                        StatusCode::CONFLICT
                    }
                    "phone_binding_rate_limited" => StatusCode::TOO_MANY_REQUESTS,
                    "phone_provider_unavailable" => StatusCode::SERVICE_UNAVAILABLE,
                    _ => StatusCode::UNPROCESSABLE_ENTITY,
                },
                code,
                match code {
                    "phone_verification_required" => {
                        "发布、评论和点赞前需验证手机号，暂不验证仍可浏览"
                    }
                    "phone_binding_conflict" => "绑定状态已变化，请重新读取",
                    "phone_binding_result_uncertain" => {
                        "验证结果待确认，请重新读取状态；仍未绑定时请重新授权"
                    }
                    "phone_binding_rate_limited" => "验证过于频繁，请稍后重试",
                    "phone_provider_unavailable" => {
                        "微信手机号验证暂不可用，请稍后重试，仍可继续浏览"
                    }
                    "phone_region_unsupported" => "当前仅支持中国大陆手机号，仍可继续浏览",
                    _ => "微信授权凭证无效，请重新授权",
                }
                .into(),
            ),
            Self::Policy(code) => (
                StatusCode::CONFLICT,
                code,
                match code {
                    "registration_blocked" => "当前微信身份禁止重新注册，请通过账号帮助申诉",
                    "account_closing" => "账号注销处理中，请查询处理结果",
                    "account_cancelled" => "账号已注销，不能恢复原账号",
                    "identity_evidence_missing" => "缺少可信微信身份，请联系平台核查",
                    "cancellation_manual_required" => "此账号需要人工办理，请通过账号帮助申请",
                    "miniapp_identity_changed" => "微信身份已改变，请重新登录",
                    "school_change_pending" => "已有待审换校申请，请先查询或撤回",
                    "school_change_review_timeout" => {
                        "申请已超过审核期限，由系统自动驳回，请刷新核对结果"
                    }
                    "school_change_relationship_required" => {
                        "旧申请未声明在读或新生关系，请撤回后重新申请"
                    }
                    "school_change_unbound" => "尚未绑定学校，请先完成首次绑定",
                    "school_change_conflict" => "换校申请已被处理或版本变化，请刷新核对结果",
                    "school_change_idempotency_conflict" => {
                        "本次提交标识已用于不同内容，请重新发起申请"
                    }
                    "school_change_document_unavailable" => {
                        "证明材料已过期、已清理或不属于本次申请"
                    }
                    "school_change_target_unavailable" => "目标学校暂不可用，请重新选择或联系平台",
                    "school_change_role_conflict" => "存在学校管理角色，请先从学校权限入口处理",
                    "school_change_source_changed" => "学校归属已变化，请刷新核对结果",
                    "school_change_account_unavailable" => "申请人账号不可用，不能批准换校",
                    "school_change_target_member_revoked" => {
                        "申请人在目标学校的成员资格已被撤销，请先核实是否允许其重新加入"
                    }
                    "school_change_self_review" => "不能审核本人换校申请，请由其他平台审核员处理",
                    _ => "业务条件已变化，请刷新后重试",
                }
                .into(),
            ),
            Self::Invalid(message) => (StatusCode::UNPROCESSABLE_ENTITY, "validation", message),
            Self::Configuration(message) => {
                tracing::error!(error = %message, "server configuration failed");
                (
                    StatusCode::SERVICE_UNAVAILABLE,
                    "unavailable",
                    "服务暂不可用或尚未配置".into(),
                )
            }
            Self::Unavailable | Self::Upstream(_) => (
                StatusCode::SERVICE_UNAVAILABLE,
                "unavailable",
                "服务暂不可用或尚未配置".into(),
            ),
            Self::Database(_) => {
                tracing::error!("forum database operation failed");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "internal",
                    "服务处理失败".into(),
                )
            }
        };
        let mut response = response_with_meta(status, code, &message, meta);
        if code == "post_admin_hidden" {
            response.headers_mut().insert(
                axum::http::header::CACHE_CONTROL,
                axum::http::HeaderValue::from_static("private, no-store"),
            );
        }
        if resource_overload {
            response.extensions_mut().insert(ResourceOverload);
        }
        if let Some(seconds) = retry_after {
            response.headers_mut().insert(
                axum::http::header::RETRY_AFTER,
                seconds.to_string().parse().expect("retry seconds"),
            );
        }
        response
    }
}

#[cfg(test)]
mod banner_tests {
    use super::*;
    #[tokio::test]
    async fn capacity_error_matches_the_public_contract() {
        let result = Error::BannerLimitExceeded.into_response();
        assert_eq!(result.status(), StatusCode::CONFLICT);
        let bytes = axum::body::to_bytes(result.into_body(), 8192)
            .await
            .unwrap();
        let actual: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../api-contract/fixtures/operations-banner-limit-error.json"
        ))
        .unwrap();
        for key in ["status", "code", "detail"] {
            assert_eq!(actual["errors"][0][key], fixture["errors"][0][key]);
        }
    }
}

#[cfg(test)]
mod logging_tests {
    use super::*;
    use axum::{Router, body::Body, http::Request, middleware, routing::get};
    use std::sync::{Arc, Mutex};
    use tower::ServiceExt;
    use tracing::instrument::WithSubscriber;

    #[derive(Clone, Default)]
    struct Logs(Arc<Mutex<Vec<u8>>>);

    impl std::io::Write for Logs {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    async fn send(router: Router, method: &str) -> (Response, Vec<serde_json::Value>) {
        send_at_level(router, method, tracing::Level::INFO).await
    }

    async fn send_at_level(
        router: Router,
        method: &str,
        level: tracing::Level,
    ) -> (Response, Vec<serde_json::Value>) {
        let logs = Logs::default();
        let writer = logs.clone();
        let subscriber = tracing_subscriber::fmt()
            .json()
            .without_time()
            .with_max_level(level)
            .with_writer(move || writer.clone())
            .finish();
        let response = router
            .layer(middleware::from_fn(normalize_errors))
            .layer(middleware::from_fn(log_errors))
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri("/api/v1/test?private=secret-query")
                    .header("x-request-id", "upload-test-request")
                    .header("cookie", "linjian_session=secret-cookie")
                    .header("x-csrf-token", "secret-csrf")
                    .body(Body::empty())
                    .unwrap(),
            )
            .with_subscriber(subscriber)
            .await
            .unwrap();
        let output = String::from_utf8(logs.0.lock().unwrap().clone()).unwrap();
        assert!(!output.contains("secret-"));
        let events = output
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        (response, events)
    }

    #[tokio::test]
    async fn failures_are_visible_at_info_filter_with_request_context() {
        for (status, code, level) in [
            (422, "validation", "WARN"),
            (429, "rate_limited", "WARN"),
            (503, "unavailable", "ERROR"),
            (500, "internal", "ERROR"),
        ] {
            let router = Router::new().route(
                "/api/v1/test",
                get(move || async move {
                    response(StatusCode::from_u16(status).unwrap(), code, "safe detail")
                }),
            );
            let (response, events) = send(router, "GET").await;
            assert_eq!(response.status().as_u16(), status);
            assert_eq!(events.len(), 1);
            assert_eq!(events[0]["level"], level);
            let fields = &events[0]["fields"];
            assert_eq!(fields["status"], status);
            assert_eq!(fields["code"], code);
            assert_eq!(fields["route"], "/api/v1/test");
            assert_eq!(fields["method"], "GET");
            assert_eq!(fields["request_id"], "upload-test-request");
            assert!(fields["elapsed_ms"].is_u64());
            let body = axum::body::to_bytes(response.into_body(), 8192)
                .await
                .unwrap();
            let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(body["errors"][0]["code"], code);
        }
    }

    #[tokio::test]
    async fn normalized_framework_errors_are_logged_but_success_is_not() {
        let router = Router::new().route("/api/v1/test", get(|| async { "ok" }));
        let (response, events) = send(router.clone(), "GET").await;
        assert_eq!(response.status(), StatusCode::OK);
        assert!(events.is_empty());
        let (response, events) = send(router, "POST").await;
        assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(events[0]["level"], "WARN");
        assert_eq!(events[0]["fields"]["code"], "method_not_allowed");
    }

    #[tokio::test]
    async fn resource_overload_does_not_flood_warning_logs_or_change_response() {
        let router = Router::new()
            .route("/api/v1/test", get(|| async { "unreachable" }))
            .layer(middleware::from_fn(
                |_: axum::extract::Request, _: axum::middleware::Next| async {
                    let mut response = Error::RateLimited.into_response();
                    response.extensions_mut().insert(ResourceOverload);
                    response
                },
            ));
        let (response, events) = send(router, "GET").await;
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        assert!(events.is_empty());
        assert_eq!(response.headers()["retry-after"], "1");
    }

    #[tokio::test]
    async fn security_rate_limits_still_have_warning_evidence() {
        for captcha in [false, true] {
            let router = Router::new().route(
                "/api/v1/test",
                get(move || async move {
                    if captcha {
                        Error::CaptchaRateLimited(60)
                    } else {
                        Error::RateLimited
                    }
                }),
            );
            let (response, events) = send(router, "GET").await;
            assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
            assert_eq!(events.len(), 1);
            assert_eq!(events[0]["level"], "WARN");
            assert_eq!(events[0]["fields"]["code"], "rate_limited");
        }
    }

    #[tokio::test]
    async fn internal_resource_rejections_preserve_the_contract_without_debug_floods() {
        for level in [tracing::Level::WARN, tracing::Level::DEBUG] {
            let budget = crate::resources::Budget::new("file_io", 1);
            let _held = budget.enter().unwrap();
            let router = Router::new().route(
                "/api/v1/test",
                get(move || {
                    let budget = budget.clone();
                    async move { budget.enter().unwrap_err() }
                }),
            );
            let (response, events) = send_at_level(router, "GET", level).await;
            assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
            assert_eq!(response.headers()["retry-after"], "1");
            assert!(events.is_empty(), "{events:?}");
            let actual = axum::body::to_bytes(response.into_body(), 8192)
                .await
                .unwrap();
            let expected =
                axum::body::to_bytes(Error::RateLimited.into_response().into_body(), 8192)
                    .await
                    .unwrap();
            assert_eq!(actual, expected);
        }
    }

    #[tokio::test]
    async fn resource_marker_never_silences_server_errors() {
        let router = Router::new().route(
            "/api/v1/test",
            get(|| async {
                let mut response = Error::Unavailable.into_response();
                response.extensions_mut().insert(ResourceOverload);
                response
            }),
        );
        let (response, events) = send(router, "GET").await;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["level"], "ERROR");
    }
}
