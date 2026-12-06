use crate::resources::Budget;
use axum::{
    body::Body,
    extract::{Request, State},
    middleware::Next,
    response::{IntoResponse, Response},
};
use http_body::{Body as HttpBody, Frame, SizeHint};
use std::{
    pin::Pin,
    task::{Context, Poll},
};
use tokio::sync::OwnedSemaphorePermit;

#[derive(Clone)]
pub struct Admission {
    requests: Budget,
    uploads: Budget,
    media_workflow: Budget,
    login: Budget,
    heavy: Budget,
    pool: Option<sqlx::PgPool>,
    read_timeout: std::time::Duration,
    request_timeout: std::time::Duration,
    long_request_timeout: std::time::Duration,
}

impl Default for Admission {
    fn default() -> Self {
        Self {
            requests: Budget::new("http_request", 64),
            uploads: Budget::new("http_upload", 4),
            media_workflow: Budget::new("http_media_workflow", 100),
            login: Budget::new("http_login", 8),
            heavy: Budget::new("http_heavy", 2),
            pool: None,
            read_timeout: std::time::Duration::from_secs(8),
            request_timeout: std::time::Duration::from_secs(12),
            long_request_timeout: std::time::Duration::from_secs(110),
        }
    }
}

impl Admission {
    pub fn with_pool(pool: sqlx::PgPool) -> Self {
        Self {
            pool: Some(pool),
            ..Self::default()
        }
    }
}

struct AdmittedBody {
    body: Body,
    permits: Vec<OwnedSemaphorePermit>,
}

impl HttpBody for AdmittedBody {
    type Data = axum::body::Bytes;
    type Error = axum::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Self::Data>, Self::Error>>> {
        let frame = Pin::new(&mut self.body).poll_frame(context);
        if matches!(frame, Poll::Ready(None) | Poll::Ready(Some(Err(_)))) {
            self.permits.clear();
        }
        frame
    }

    fn is_end_stream(&self) -> bool {
        self.body.is_end_stream()
    }
    fn size_hint(&self) -> SizeHint {
        self.body.size_hint()
    }
}

pub async fn admit(State(admission): State<Admission>, request: Request, next: Next) -> Response {
    if matches!(request.uri().path(), "/healthz" | "/readyz") {
        return next.run(request).await;
    }
    let login = request.uri().path().starts_with("/api/v1/auth/");
    let path = request.uri().path();
    let upload_route = [
        "/media",
        "/avatar-assets",
        "/resource-artwork",
        "/school-change-documents",
        "/site-logo-preparations",
        "/home-menu-imports",
        "/blocked-word-imports",
        "/post-imports",
    ]
    .iter()
    .any(|suffix| path.ends_with(suffix));
    let upload = !matches!(
        *request.method(),
        axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
    ) && (upload_route
        || !request
            .headers()
            .get(axum::http::header::CONTENT_TYPE)
            .is_some_and(|value| {
                value.as_bytes().starts_with(b"application/json")
                    || value.as_bytes().starts_with(b"application/vnd.api+json")
            }));
    let heavy = ["-imports", "post-seed", "operation-reports", "/statistics"]
        .iter()
        .any(|fragment| path.contains(fragment));
    let media_workflow = path.starts_with("/api/v1/schools/")
        && (path.contains("/media/")
            || (upload && path.ends_with("/media"))
            || path.contains("/media-draft-leases/")
            || (request.method() == axum::http::Method::POST && path.ends_with("/posts")));
    let mut permits = Vec::with_capacity(2);
    let budget = if login {
        &admission.login
    } else if media_workflow {
        &admission.media_workflow
    } else {
        &admission.requests
    };
    match budget.enter() {
        Ok(permit) => permits.push(permit),
        Err(error) => return error.into_response(),
    }
    if upload && !media_workflow {
        match admission.uploads.enter() {
            Ok(permit) => permits.push(permit),
            Err(error) => return error.into_response(),
        }
    }
    if heavy {
        match admission.heavy.enter() {
            Ok(permit) => permits.push(permit),
            Err(error) => return error.into_response(),
        }
    }
    let started = std::time::Instant::now();
    let route = request
        .extensions()
        .get::<axum::extract::MatchedPath>()
        .map(|path| path.as_str().to_owned())
        .unwrap_or_else(|| "unmatched".into());
    let endpoint = (request.method() == axum::http::Method::GET)
        .then(|| super::home_reads::endpoint(&route))
        .flatten();
    if let Some(endpoint) = endpoint {
        tracing::info!(endpoint, route, "home read request started");
    }
    // Bound the entire API chain: authentication, pool acquisition, all queries,
    // external calls and privacy projection. A statement timeout alone is not enough.
    let timeout = if matches!(
        *request.method(),
        axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
    ) {
        admission.read_timeout
    } else if login {
        admission.request_timeout
    } else if upload || heavy {
        admission.long_request_timeout
    } else {
        admission.request_timeout
    };
    let response = match tokio::time::timeout(timeout, next.run(request)).await {
        Ok(response) => response,
        Err(_) => {
            tracing::warn!(
                endpoint,
                route,
                timeout_ms = timeout.as_millis() as u64,
                "API request deadline exceeded"
            );
            let mut response = super::error::response(
                axum::http::StatusCode::SERVICE_UNAVAILABLE,
                "unavailable",
                "请求处理超时，请稍后重试",
            );
            response.headers_mut().insert(
                axum::http::header::CACHE_CONTROL,
                axum::http::HeaderValue::from_static("no-store"),
            );
            response
        }
    };
    let pool_size = admission.pool.as_ref().map(sqlx::PgPool::size);
    let pool_idle = admission.pool.as_ref().map(sqlx::PgPool::num_idle);
    tracing::debug!(
        route,
        status = response.status().as_u16(),
        elapsed_ms = started.elapsed().as_millis() as u64,
        pool_size,
        pool_idle,
        "http request completed"
    );
    if let Some(endpoint) = endpoint {
        tracing::info!(
            endpoint,
            status = response.status().as_u16(),
            elapsed_ms = started.elapsed().as_millis() as u64,
            pool_size,
            pool_idle,
            "home read request completed"
        );
    }
    let (parts, body) = response.into_parts();
    Response::from_parts(parts, Body::new(AdmittedBody { body, permits }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Router,
        http::{Request as HttpRequest, StatusCode},
        routing::{get, post},
    };
    use tower::ServiceExt;

    fn router(admission: Admission) -> Router {
        Router::new()
            .route("/api/v1/items", get(|| async { "items" }))
            .route("/api/v1/auth/admin-login", post(|| async { "login" }))
            .route("/api/v1/schools/test/media", post(|| async { "upload" }))
            .route("/api/v1/avatar-assets", post(|| async { "avatar" }))
            .route("/api/v1/schools/test/media/item", get(|| async { "image" }))
            .route(
                "/api/v1/schools/test/media-draft-leases/draft",
                axum::routing::put(|| async { "lease" }),
            )
            .route("/api/v1/schools/test/posts", post(|| async { "post" }))
            .layer(axum::middleware::from_fn_with_state(admission, admit))
    }

    #[tokio::test]
    async fn one_hundred_media_flow_requests_have_bounded_capacity_separate_from_normal_requests() {
        let admission = Admission::default();
        let normal_permits: Vec<_> = (0..64)
            .map(|_| admission.requests.enter().unwrap())
            .collect();
        let upload_permits: Vec<_> = (0..4).map(|_| admission.uploads.enter().unwrap()).collect();
        let app = router(admission);
        let rejected = app
            .clone()
            .oneshot(
                HttpRequest::post("/api/v1/avatar-assets")
                    .body(Body::new(UnreadBody))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(rejected.status(), StatusCode::TOO_MANY_REQUESTS);
        let mut responses = Vec::new();
        for index in 0..100 {
            let request = match index % 4 {
                0 => HttpRequest::post("/api/v1/schools/test/media"),
                1 => HttpRequest::get("/api/v1/schools/test/media/item"),
                2 => HttpRequest::put("/api/v1/schools/test/media-draft-leases/draft"),
                _ => HttpRequest::post("/api/v1/schools/test/posts"),
            };
            let response = app
                .clone()
                .oneshot(request.body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            responses.push(response);
        }
        let rejected = app
            .clone()
            .oneshot(
                HttpRequest::post("/api/v1/schools/test/media")
                    .body(Body::new(UnreadBody))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(rejected.status(), StatusCode::TOO_MANY_REQUESTS);
        drop(responses);
        assert_eq!(
            app.oneshot(
                HttpRequest::post("/api/v1/schools/test/media")
                    .body(Body::empty())
                    .unwrap()
            )
            .await
            .unwrap()
            .status(),
            StatusCode::OK
        );
        drop(normal_permits);
        drop(upload_permits);
    }

    #[tokio::test]
    async fn post_summary_deadline_cancels_work_and_releases_request_capacity() {
        deadline_cancels_work_and_releases_request_capacity("post-summaries").await;
    }

    #[tokio::test]
    async fn home_menu_deadline_cancels_work_and_releases_request_capacity() {
        deadline_cancels_work_and_releases_request_capacity("home-menu").await;
    }

    #[tokio::test]
    async fn hot_posts_deadline_cancels_work_and_releases_request_capacity() {
        deadline_cancels_work_and_releases_request_capacity("hot-posts").await;
    }

    #[tokio::test]
    async fn other_api_requests_also_bound_inner_middleware_and_release_capacity() {
        for (method, path) in [
            ("POST", "/api/v1/auth/miniapp/refresh"),
            ("GET", "/api/v1/miniapp/notification-summary"),
            ("GET", "/api/v1/miniapp/phone-binding"),
            ("GET", "/api/v1/site-settings"),
            ("POST", "/api/v1/schools/test/posts"),
            ("POST", "/api/v1/schools/test/media"),
            ("POST", "/api/v1/schools/test/post-seed"),
        ] {
            let admission = Admission {
                requests: Budget::new("test", 1),
                login: Budget::new("test-login", 1),
                read_timeout: std::time::Duration::from_millis(10),
                request_timeout: std::time::Duration::from_millis(10),
                long_request_timeout: std::time::Duration::from_millis(10),
                ..Default::default()
            };
            let router = Router::new()
                .route(path, get(|| async { "ok" }).post(|| async { "ok" }))
                .route("/api/v1/items", get(|| async { "items" }))
                .layer(axum::middleware::from_fn(
                    |request: Request, next: Next| async move {
                        if request.uri().path() != "/api/v1/items" {
                            std::future::pending::<()>().await;
                        }
                        next.run(request).await
                    },
                ))
                .layer(axum::middleware::from_fn_with_state(admission, admit));
            let result = tokio::time::timeout(
                std::time::Duration::from_millis(100),
                router.clone().oneshot(
                    HttpRequest::builder()
                        .method(method)
                        .uri(path)
                        .header("content-type", "application/vnd.api+json")
                        .body(Body::empty())
                        .unwrap(),
                ),
            )
            .await;
            let response = result
                .unwrap_or_else(|_| panic!("unbounded API request: {path}"))
                .unwrap();
            assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE, "{path}");
            drop(response);
            let response = router
                .oneshot(
                    HttpRequest::builder()
                        .uri("/api/v1/items")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK, "capacity leaked: {path}");
        }
    }

    async fn deadline_cancels_work_and_releases_request_capacity(endpoint: &str) {
        use std::sync::{
            Arc,
            atomic::{AtomicBool, Ordering},
        };
        struct Cancelled(Arc<AtomicBool>);
        impl Drop for Cancelled {
            fn drop(&mut self) {
                self.0.store(true, Ordering::SeqCst);
            }
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        let probe = cancelled.clone();
        let admission = Admission {
            requests: Budget::new("test", 1),
            read_timeout: std::time::Duration::from_millis(10),
            ..Default::default()
        };
        let router = Router::new()
            .route(
                &format!("/api/v1/schools/{{school}}/{endpoint}"),
                get(|| async { "posts" }),
            )
            .route("/api/v1/items", get(|| async { "items" }))
            // Simulate a wait in an inner middleware, outside the route handler.
            .layer(axum::middleware::from_fn(
                move |request: Request, next: Next| {
                    let probe = probe.clone();
                    async move {
                        if super::super::home_reads::endpoint(request.uri().path()).is_some() {
                            let _cancelled = Cancelled(probe);
                            std::future::pending::<()>().await;
                        }
                        next.run(request).await
                    }
                },
            ))
            .layer(axum::middleware::from_fn_with_state(admission, admit));
        let response = tokio::time::timeout(
            std::time::Duration::from_secs(1),
            router.clone().oneshot(
                HttpRequest::builder()
                    .uri(format!("/api/v1/schools/test/{endpoint}"))
                    .body(Body::empty())
                    .unwrap(),
            ),
        )
        .await
        .expect("request must terminate")
        .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert!(cancelled.load(Ordering::SeqCst));
        let bytes = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        let document: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(document["errors"][0]["code"], "unavailable");
        let recovered = router
            .oneshot(
                HttpRequest::builder()
                    .uri("/api/v1/items")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(recovered.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn response_lifetime_counts_and_login_has_reserved_capacity() {
        let admission = Admission {
            requests: Budget::new("test", 1),
            ..Default::default()
        };
        let router = router(admission);
        let first = router
            .clone()
            .oneshot(
                HttpRequest::builder()
                    .uri("/api/v1/items")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(first.status(), StatusCode::OK);
        let second = router
            .clone()
            .oneshot(
                HttpRequest::builder()
                    .uri("/api/v1/items")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(second.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(second.headers()["retry-after"], "1");
        let login = router
            .clone()
            .oneshot(
                HttpRequest::builder()
                    .method("POST")
                    .uri("/api/v1/auth/admin-login")
                    .header("content-type", "application/vnd.api+json")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(login.status(), StatusCode::OK);
        drop(first);
        let third = router
            .oneshot(
                HttpRequest::builder()
                    .uri("/api/v1/items")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(third.status(), StatusCode::OK);
    }

    struct UnreadBody;
    impl HttpBody for UnreadBody {
        type Data = axum::body::Bytes;
        type Error = std::convert::Infallible;
        fn poll_frame(
            self: Pin<&mut Self>,
            _: &mut Context<'_>,
        ) -> Poll<Option<Result<Frame<Self::Data>, Self::Error>>> {
            panic!("rejected upload must not collect its body")
        }
    }

    #[tokio::test]
    async fn upload_admission_precedes_collection_and_cannot_be_bypassed_with_json_header() {
        let admission = Admission {
            media_workflow: Budget::new("test", 1),
            ..Default::default()
        };
        let permit = admission.media_workflow.enter().unwrap();
        let response = router(admission)
            .oneshot(
                HttpRequest::builder()
                    .method("POST")
                    .uri("/api/v1/schools/test/media")
                    .header("content-type", "application/json")
                    .body(Body::new(UnreadBody))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../api-contract/fixtures/resource-rate-limited.json"
        ))
        .unwrap();
        let bytes = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&bytes).unwrap(),
            fixture["body"]
        );
        drop(permit);
    }
}
