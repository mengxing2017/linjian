mod body;
#[cfg(test)]
mod bounded_tests;
mod policy;
mod queue;

use crate::{config::http_admission::Mode, resources::Budget};
use axum::{
    extract::{Request, State},
    middleware::Next,
    response::{IntoResponse, Response},
};
use body::{AdmittedBody, Completion};
use policy::Policy;
use queue::{Queue, Rejection};
use tokio::time::{Duration, Instant};

#[derive(Clone)]
pub struct Admission {
    mode: Mode,
    requests: Budget,
    reads: Queue,
    writes: Queue,
    other: Queue,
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
        let settings = crate::config::http_admission::Queues::default();
        let queue = |class, settings: crate::config::http_admission::QueueSettings| {
            Queue::new(
                class,
                settings.active,
                settings.capacity,
                Duration::from_millis(settings.wait_ms),
            )
        };
        Self {
            mode: Mode::default(),
            requests: Budget::new("http_request", 64),
            reads: queue("read", settings.read),
            writes: queue("write", settings.write),
            other: queue("other", settings.other),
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
    pub fn with_pool(
        pool: sqlx::PgPool,
        mode: Mode,
        settings: crate::config::http_admission::Queues,
    ) -> Self {
        let mut admission = Self {
            mode,
            pool: Some(pool),
            ..Self::default()
        };
        for (class, queue, target) in [
            ("read", settings.read, &mut admission.reads),
            ("write", settings.write, &mut admission.writes),
            ("other", settings.other, &mut admission.other),
        ] {
            *target = Queue::new(
                class,
                queue.active,
                if mode == Mode::Immediate {
                    0
                } else {
                    queue.capacity
                },
                Duration::from_millis(queue.wait_ms),
            );
        }
        tracing::info!(
            ?mode,
            ?settings,
            media_active = 100,
            login_active = 8,
            "HTTP admission policy initialized"
        );
        admission
    }
}

struct Attempt {
    route: String,
    class: &'static str,
    started: Instant,
    phase: &'static str,
    finished: bool,
}

impl Attempt {
    fn reject(&mut self, error: crate::business::Error, reason: &'static str) -> Response {
        self.finished = true;
        let mut response = error.into_response();
        if response.status() == axum::http::StatusCode::TOO_MANY_REQUESTS {
            response
                .extensions_mut()
                .insert(super::error::ResourceOverload);
        }
        response.headers_mut().insert(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("no-store"),
        );
        metrics::counter!("linjian_http_admission_rejections_total", "class" => self.class, "reason" => reason).increment(1);
        crate::observability::performance::http_finished(
            self.class,
            &self.route,
            response.status().as_u16(),
            reason,
            self.started.elapsed(),
        );
        tracing::debug!(
            class = self.class,
            route = self.route,
            reason,
            status = response.status().as_u16(),
            elapsed_ms = self.started.elapsed().as_millis() as u64,
            "http admission rejected"
        );
        response
    }
}

impl Drop for Attempt {
    fn drop(&mut self) {
        if !self.finished {
            crate::observability::performance::http_finished(
                self.class,
                &self.route,
                0,
                "cancelled_before_headers",
                self.started.elapsed(),
            );
            tracing::info!(
                class = self.class,
                route = self.route,
                phase = self.phase,
                outcome = "cancelled_before_headers",
                elapsed_ms = self.started.elapsed().as_millis() as u64,
                "http request cancelled"
            );
        }
    }
}

pub async fn admit(State(admission): State<Admission>, request: Request, next: Next) -> Response {
    if matches!(request.uri().path(), "/healthz" | "/readyz") {
        return next.run(request).await;
    }
    let started = Instant::now();
    let route = request
        .extensions()
        .get::<axum::extract::MatchedPath>()
        .map(|path| path.as_str().to_owned())
        .unwrap_or_else(|| "unmatched".into());
    let policy = Policy::for_request(&request, &route);
    metrics::counter!("linjian_http_admission_arrivals_total", "class" => policy.class)
        .increment(1);
    let login = policy.class == "login";
    let media_workflow = policy.class == "media";
    let upload = policy.upload;
    let heavy = policy.heavy;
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
    let deadline = started + timeout;
    tracing::debug!(class = policy.class, route, "http admission arrived");
    let mut attempt = Attempt {
        route: route.clone(),
        class: policy.class,
        started,
        phase: "waiting",
        finished: false,
    };
    let mut permits = Vec::with_capacity(2);
    let queued = if !login && !media_workflow && admission.mode != Mode::Legacy {
        let queue = match policy.class {
            "read" => &admission.reads,
            "write" => &admission.writes,
            _ => &admission.other,
        };
        match queue.enter(deadline).await {
            Ok(permit) => Some(permit),
            Err(Rejection { error, reason }) => {
                return attempt.reject(error, reason);
            }
        }
    } else {
        let budget = if login {
            &admission.login
        } else if media_workflow {
            &admission.media_workflow
        } else {
            &admission.requests
        };
        match budget.enter() {
            Ok(permit) => permits.push(permit),
            Err(error) => return attempt.reject(error, "active_full"),
        }
        None
    };
    if upload && !media_workflow {
        match admission.uploads.enter() {
            Ok(permit) => permits.push(permit),
            Err(error) => return attempt.reject(error, "upload_full"),
        }
    }
    if heavy {
        match admission.heavy.enter() {
            Ok(permit) => permits.push(permit),
            Err(error) => return attempt.reject(error, "heavy_full"),
        }
    }
    let execution_started = Instant::now();
    metrics::histogram!("linjian_http_admission_wait_seconds", "class" => policy.class)
        .record(started.elapsed().as_secs_f64());
    metrics::counter!("linjian_http_admission_admitted_total", "class" => policy.class)
        .increment(1);
    attempt.phase = "executing";
    tracing::info!(
        class = policy.class,
        route,
        queue_ms = started.elapsed().as_millis() as u64,
        "http execution started"
    );
    let endpoint = (request.method() == axum::http::Method::GET)
        .then(|| super::home_reads::endpoint(&route))
        .flatten();
    if let Some(endpoint) = endpoint {
        tracing::info!(endpoint, route, "home read request started");
    }
    let response = match tokio::time::timeout_at(
        deadline,
        crate::observability::database::with_workload(
            crate::observability::database::Workload::for_class(policy.class),
            crate::observability::database::with_deadline(deadline, next.run(request)),
        ),
    )
    .await
    {
        Ok(response) => response,
        Err(_) => {
            metrics::counter!("linjian_http_admission_rejections_total", "class" => policy.class, "reason" => "request_timeout").increment(1);
            crate::observability::performance::http_finished(
                policy.class,
                &route,
                503,
                "handler_timeout",
                started.elapsed(),
            );
            attempt.finished = true;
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
            return response;
        }
    };
    attempt.finished = true;
    let pool_size = admission.pool.as_ref().map(sqlx::PgPool::size);
    let pool_idle = admission.pool.as_ref().map(sqlx::PgPool::num_idle);
    tracing::info!(
        class = policy.class,
        route,
        status = response.status().as_u16(),
        elapsed_ms = started.elapsed().as_millis() as u64,
        handler_ms = execution_started.elapsed().as_millis() as u64,
        pool_size,
        pool_idle,
        "http response headers completed"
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
    AdmittedBody::wrap(
        response,
        permits,
        queued,
        Completion {
            started,
            headers: Instant::now(),
            deadline,
            route,
            class: policy.class,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Router,
        body::Body,
        http::{Request as HttpRequest, StatusCode},
        routing::{get, post},
    };
    use http_body::{Body as HttpBody, Frame};
    use std::{
        pin::Pin,
        task::{Context, Poll},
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
        let admission = Admission {
            mode: Mode::Legacy,
            ..Default::default()
        };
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
            let request = match index % 3 {
                0 => HttpRequest::post("/api/v1/schools/test/media"),
                1 => HttpRequest::get("/api/v1/schools/test/media/item"),
                _ => HttpRequest::put("/api/v1/schools/test/media-draft-leases/draft"),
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
                mode: Mode::Legacy,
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
            mode: Mode::Legacy,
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
            mode: Mode::Legacy,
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
