use super::*;
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request as HttpRequest, StatusCode},
    routing::{get, post},
};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use tower::ServiceExt;

async fn waiting(queue: &Queue, count: usize) {
    for _ in 0..1000 {
        if queue.counts().2 == count {
            return;
        }
        tokio::task::yield_now().await;
    }
    panic!("queue did not reach {count} waiting requests");
}

fn pending(
    queue: Queue,
    deadline: Instant,
) -> tokio::task::JoinHandle<Result<queue::Permit, Rejection>> {
    tokio::spawn(async move { queue.enter(deadline).await })
}

fn request(method: Method, path: &str) -> Request {
    HttpRequest::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/vnd.api+json")
        .body(Body::empty())
        .unwrap()
}

fn app(admission: Admission) -> Router {
    Router::new()
        .route("/api/v1/items", get(|| async { "items" }))
        .route("/api/v1/comments", post(|| async { "comment" }))
        .route("/api/v1/auth/login", post(|| async { "login" }))
        .route("/healthz", get(|| async { "healthy" }))
        .layer(axum::middleware::from_fn_with_state(admission, admit))
}

#[tokio::test(start_paused = true)]
async fn text_and_image_posts_share_write_queue_without_consuming_upload_workflow_slots() {
    let writes = Queue::new("write", 1, 1, Duration::from_secs(1));
    let admission = Admission {
        writes: writes.clone(),
        ..Default::default()
    };
    let media = admission.media_workflow.enter().unwrap();
    let router = Router::new()
        .route("/api/v1/schools/{school}/posts", post(|| async { "post" }))
        .layer(axum::middleware::from_fn_with_state(admission, admit));
    let first = router
        .clone()
        .oneshot(request(Method::POST, "/api/v1/schools/test/posts"))
        .await
        .unwrap();
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(writes.counts(), (1, 1, 0));
    let queued_router = router.clone();
    let image = tokio::spawn(async move {
        let mut image = request(Method::POST, "/api/v1/schools/test/posts");
        *image.body_mut() =
            Body::from(r#"{"data":{"attributes":{"image_asset_ids":["fixture"]}}}"#);
        queued_router.oneshot(image).await.unwrap()
    });
    waiting(&writes, 1).await;
    let rejected = router
        .oneshot(request(Method::POST, "/api/v1/schools/test/posts"))
        .await
        .unwrap();
    assert_eq!(rejected.status(), StatusCode::TOO_MANY_REQUESTS);
    drop(first);
    let response = image.await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    drop(response);
    drop(media);
    assert_eq!(writes.counts(), (0, 0, 0));
}

#[tokio::test(start_paused = true)]
async fn cancelled_buffer_messages_never_invoke_the_business_handler() {
    let writes = Queue::new("write", 1, 2, Duration::from_secs(1));
    let held = writes
        .enter(Instant::now() + Duration::from_secs(5))
        .await
        .unwrap();
    let invoked = Arc::new(AtomicBool::new(false));
    let observed = invoked.clone();
    let router = Router::new()
        .route(
            "/api/v1/comments",
            post(move || {
                let invoked = invoked.clone();
                async move {
                    invoked.store(true, Ordering::SeqCst);
                    "unexpected"
                }
            }),
        )
        .layer(axum::middleware::from_fn_with_state(
            Admission {
                writes: writes.clone(),
                ..Default::default()
            },
            admit,
        ));
    let cancelled = tokio::spawn(async move {
        router
            .oneshot(request(Method::POST, "/api/v1/comments"))
            .await
            .unwrap()
    });
    waiting(&writes, 1).await;
    cancelled.abort();
    assert!(cancelled.await.unwrap_err().is_cancelled());
    drop(held);
    drop(
        writes
            .enter(Instant::now() + Duration::from_secs(5))
            .await
            .unwrap(),
    );
    assert!(!observed.load(Ordering::SeqCst));
    assert_eq!(writes.counts(), (0, 0, 0));
}

#[tokio::test(start_paused = true)]
async fn residence_and_execution_are_bounded_and_router_clones_share_capacity() {
    let reads = Queue::new("read", 1, 1, Duration::from_secs(1));
    let admission = Admission {
        reads: reads.clone(),
        ..Default::default()
    };
    let router = app(admission);
    let response = router
        .clone()
        .oneshot(request(Method::GET, "/api/v1/items"))
        .await
        .unwrap();
    let queued_app = router.clone();
    let queued = tokio::spawn(async move {
        queued_app
            .oneshot(request(Method::GET, "/api/v1/items"))
            .await
            .unwrap()
    });
    waiting(&reads, 1).await;
    assert_eq!(reads.counts(), (1, 2, 1));
    let rejected = router
        .clone()
        .oneshot(request(Method::GET, "/api/v1/items"))
        .await
        .unwrap();
    assert_eq!(rejected.status(), StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(rejected.headers()["retry-after"], "1");
    assert_eq!(rejected.headers()["cache-control"], "no-store");
    let document: serde_json::Value =
        serde_json::from_slice(&to_bytes(rejected.into_body(), 4096).await.unwrap()).unwrap();
    assert_eq!(document["errors"][0]["code"], "rate_limited");
    for (method, path) in [
        (Method::POST, "/api/v1/comments"),
        (Method::POST, "/api/v1/auth/login"),
        (Method::GET, "/healthz"),
    ] {
        let independent = router.clone().oneshot(request(method, path)).await.unwrap();
        assert_eq!(independent.status(), StatusCode::OK);
    }
    drop(response);
    let admitted = queued.await.unwrap();
    assert_eq!(admitted.status(), StatusCode::OK);
    assert_eq!(reads.counts(), (1, 1, 0));
    assert_eq!(to_bytes(admitted.into_body(), 4096).await.unwrap(), "items");
    assert_eq!(reads.counts(), (0, 0, 0));
}

#[tokio::test(start_paused = true)]
async fn waiting_is_fifo_and_new_arrivals_do_not_bypass_registered_waiters() {
    let queue = Queue::new("read", 1, 3, Duration::from_secs(5));
    let deadline = Instant::now() + Duration::from_secs(10);
    let held = queue.enter(deadline).await.unwrap();
    let first = pending(queue.clone(), deadline);
    waiting(&queue, 1).await;
    let second = pending(queue.clone(), deadline);
    waiting(&queue, 2).await;
    drop(held);
    let first_permit = first.await.unwrap().unwrap();
    assert!(!second.is_finished());
    let newest = pending(queue.clone(), deadline);
    waiting(&queue, 2).await;
    drop(first_permit);
    let second_permit = second.await.unwrap().unwrap();
    assert!(!newest.is_finished());
    drop(second_permit);
    drop(newest.await.unwrap().unwrap());
    assert_eq!(queue.counts(), (0, 0, 0));
}

#[tokio::test(start_paused = true)]
async fn timeout_and_cancellation_release_residence_and_waiter_positions() {
    let queue = Queue::new("write", 1, 1, Duration::from_millis(250));
    let deadline = Instant::now() + Duration::from_secs(10);
    let held = queue.enter(deadline).await.unwrap();
    let cancelled = pending(queue.clone(), deadline);
    waiting(&queue, 1).await;
    cancelled.abort();
    assert!(matches!(cancelled.await, Err(error) if error.is_cancelled()));
    assert_eq!(queue.counts(), (1, 1, 0));
    let expired = pending(queue.clone(), deadline);
    waiting(&queue, 1).await;
    tokio::time::advance(Duration::from_millis(250)).await;
    let error = expired.await.unwrap().err().unwrap();
    assert_eq!(error.reason, "queue_timeout");
    assert!(matches!(error.error, crate::business::Error::RateLimited));
    assert_eq!(queue.counts(), (1, 1, 0));
    drop(held);
    drop(queue.enter(deadline).await.unwrap());
    assert_eq!(queue.counts(), (0, 0, 0));
}

#[tokio::test(start_paused = true)]
async fn closed_queue_and_expired_deadline_are_unavailable_without_leaks() {
    let queue = Queue::new("read", 1, 1, Duration::from_secs(1));
    let error = queue.enter(Instant::now()).await.err().unwrap();
    assert_eq!(error.reason, "request_timeout");
    assert!(matches!(error.error, crate::business::Error::Unavailable));
    assert_eq!(queue.counts(), (0, 0, 0));
    queue.close();
    let error = queue
        .enter(Instant::now() + Duration::from_secs(1))
        .await
        .err()
        .unwrap();
    assert_eq!(error.reason, "queue_closed");
    assert!(matches!(error.error, crate::business::Error::Unavailable));
    assert_eq!(queue.counts(), (0, 0, 0));
}

#[tokio::test(start_paused = true)]
async fn zero_extra_residence_has_no_waiting_capacity() {
    let queue = Queue::new("read", 1, 0, Duration::from_secs(100));
    let deadline = Instant::now() + Duration::from_secs(1);
    let held = queue.enter(deadline).await.unwrap();
    let error = queue.enter(deadline).await.err().unwrap();
    assert_eq!(error.reason, "resident_full");
    assert_eq!(queue.counts(), (1, 1, 0));
    drop(held);
    drop(queue.enter(deadline).await.unwrap());
}

#[tokio::test(start_paused = true)]
async fn queue_wait_consumes_the_original_request_deadline() {
    let reads = Queue::new("read", 1, 1, Duration::from_secs(1));
    let held = reads
        .enter(Instant::now() + Duration::from_secs(2))
        .await
        .unwrap();
    let admission = Admission {
        reads: reads.clone(),
        read_timeout: Duration::from_millis(100),
        ..Default::default()
    };
    let router = Router::new()
        .route(
            "/api/v1/items",
            get(|| async { std::future::pending::<String>().await }),
        )
        .layer(axum::middleware::from_fn_with_state(admission, admit));
    let started = Instant::now();
    let response = tokio::spawn(async move {
        router
            .oneshot(request(Method::GET, "/api/v1/items"))
            .await
            .unwrap()
    });
    waiting(&reads, 1).await;
    tokio::time::advance(Duration::from_millis(60)).await;
    drop(held);
    let response = response.await.unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(started.elapsed(), Duration::from_millis(100));
    assert_eq!(reads.counts(), (0, 0, 0));
}

#[tokio::test(start_paused = true)]
async fn queued_request_rechecks_authorization_when_it_starts() {
    let reads = Queue::new("read", 1, 1, Duration::from_secs(1));
    let held = reads
        .enter(Instant::now() + Duration::from_secs(2))
        .await
        .unwrap();
    let authorized = Arc::new(AtomicBool::new(true));
    let current = authorized.clone();
    let admission = Admission {
        reads: reads.clone(),
        ..Default::default()
    };
    let router = Router::new()
        .route(
            "/api/v1/items",
            get(move || {
                let current = current.clone();
                async move {
                    if current.load(Ordering::SeqCst) {
                        StatusCode::OK
                    } else {
                        StatusCode::FORBIDDEN
                    }
                }
            }),
        )
        .layer(axum::middleware::from_fn_with_state(admission, admit));
    let response = tokio::spawn(async move {
        router
            .oneshot(request(Method::GET, "/api/v1/items"))
            .await
            .unwrap()
    });
    waiting(&reads, 1).await;
    authorized.store(false, Ordering::SeqCst);
    drop(held);
    assert_eq!(response.await.unwrap().status(), StatusCode::FORBIDDEN);
    assert_eq!(reads.counts(), (0, 0, 0));
}

#[tokio::test(start_paused = true)]
async fn pending_body_is_woken_by_deadline_and_releases_capacity_without_new_frames() {
    let reads = Queue::new("read", 1, 0, Duration::ZERO);
    let admission = Admission {
        reads: reads.clone(),
        read_timeout: Duration::from_millis(100),
        ..Default::default()
    };
    let router = Router::new()
        .route(
            "/api/v1/items",
            get(|| async {
                Body::from_stream(futures_util::stream::pending::<
                    Result<axum::body::Bytes, std::io::Error>,
                >())
            }),
        )
        .layer(axum::middleware::from_fn_with_state(admission, admit));
    let response = router
        .oneshot(request(Method::GET, "/api/v1/items"))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(reads.counts(), (1, 1, 0));
    let started = Instant::now();
    assert!(to_bytes(response.into_body(), 4096).await.is_err());
    assert_eq!(started.elapsed(), Duration::from_millis(100));
    assert_eq!(reads.counts(), (0, 0, 0));
}

#[tokio::test(start_paused = true)]
async fn body_error_and_drop_release_capacity() {
    for failing in [false, true] {
        let reads = Queue::new("read", 1, 0, Duration::ZERO);
        let admission = Admission {
            reads: reads.clone(),
            ..Default::default()
        };
        let router = Router::new()
            .route(
                "/api/v1/items",
                get(|| async {
                    Body::from_stream(futures_util::stream::once(async {
                        Err::<axum::body::Bytes, _>(std::io::Error::other("test"))
                    }))
                }),
            )
            .layer(axum::middleware::from_fn_with_state(admission, admit));
        let response = router
            .oneshot(request(Method::GET, "/api/v1/items"))
            .await
            .unwrap();
        assert_eq!(reads.counts(), (1, 1, 0));
        if failing {
            assert!(to_bytes(response.into_body(), 4096).await.is_err());
        } else {
            drop(response);
        }
        assert_eq!(reads.counts(), (0, 0, 0));
    }
}

#[tokio::test]
async fn handler_panic_unwinds_both_permits() {
    async fn panic_handler() -> StatusCode {
        panic!("test handler");
    }
    let reads = Queue::new("read", 1, 0, Duration::ZERO);
    let admission = Admission {
        reads: reads.clone(),
        ..Default::default()
    };
    let router = Router::new()
        .route("/api/v1/items", get(panic_handler))
        .layer(axum::middleware::from_fn_with_state(admission, admit));
    assert!(
        tokio::spawn(async move { router.oneshot(request(Method::GET, "/api/v1/items")).await })
            .await
            .unwrap_err()
            .is_panic()
    );
    assert_eq!(reads.counts(), (0, 0, 0));
}

#[test]
fn method_and_template_route_select_workload_not_user_controlled_ids() {
    for (method, route, expected) in [
        (
            Method::GET,
            "/api/v1/schools/{school}/post-summaries",
            "read",
        ),
        (Method::GET, "/api/v1/schools/{school}/posts/{id}", "read"),
        (
            Method::GET,
            "/api/v1/schools/{school}/posts/{id}/comment-threads",
            "read",
        ),
        (
            Method::GET,
            "/api/v1/schools/{school}/posts/{id}/interaction-state",
            "read",
        ),
        (
            Method::POST,
            "/api/v1/schools/{school}/posts/{id}/comments",
            "write",
        ),
        (
            Method::PUT,
            "/api/v1/schools/{school}/posts/{id}/reactions/{kind}",
            "write",
        ),
        (
            Method::DELETE,
            "/api/v1/schools/{school}/posts/{id}/reactions/{kind}",
            "write",
        ),
        (Method::POST, "/api/v1/schools/{school}/posts", "write"),
        (Method::GET, "/api/v1/schools/{school}/media/{id}", "media"),
        (
            Method::PUT,
            "/api/v1/schools/{school}/media-draft-leases/{draft}",
            "media",
        ),
        (Method::POST, "/api/v1/schools/{school}/media", "media"),
        (Method::POST, "/api/v1/avatar-assets", "other"),
        (Method::GET, "/api/v1/statistics/overview", "other"),
        (Method::POST, "/api/v1/schools/{school}/post-seed", "other"),
        (Method::POST, "/api/v1/auth/miniapp/refresh", "login"),
        (Method::GET, "unmatched", "other"),
    ] {
        let request = request(method, "/api/v1/schools/statistics/media/evil/posts");
        let policy = Policy::for_request(&request, route);
        assert_eq!(policy.class, expected, "{route}");
    }
}

#[tokio::test(start_paused = true)]
async fn default_media_pool_remains_shared_and_independent_of_full_ordinary_execution() {
    let admission = Admission::default();
    let deadline = Instant::now() + Duration::from_secs(1);
    let mut ordinary = Vec::new();
    for (queue, count) in [
        (&admission.reads, 32),
        (&admission.writes, 16),
        (&admission.other, 16),
    ] {
        for _ in 0..count {
            ordinary.push(queue.enter(deadline).await.unwrap());
        }
    }
    let router = Router::new()
        .route(
            "/api/v1/schools/{school}/media",
            post(|| async { "upload" }),
        )
        .route(
            "/api/v1/schools/{school}/media/{id}",
            get(|| async { "image" }),
        )
        .route(
            "/api/v1/schools/{school}/media-draft-leases/{draft}",
            axum::routing::put(|| async { "lease" }),
        )
        .route("/api/v1/schools/{school}/posts", post(|| async { "post" }))
        .layer(axum::middleware::from_fn_with_state(admission, admit));
    let routes = [
        (Method::POST, "/api/v1/schools/test/media"),
        (Method::GET, "/api/v1/schools/test/media/id"),
        (Method::PUT, "/api/v1/schools/test/media-draft-leases/draft"),
    ];
    let mut responses = Vec::new();
    for index in 0..100 {
        let (method, path) = &routes[index % routes.len()];
        let response = router
            .clone()
            .oneshot(request(method.clone(), path))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        responses.push(response);
    }
    let rejected = router
        .clone()
        .oneshot(request(Method::POST, "/api/v1/schools/test/media"))
        .await
        .unwrap();
    assert_eq!(rejected.status(), StatusCode::TOO_MANY_REQUESTS);
    drop(responses);
    let recovered = router
        .oneshot(request(Method::POST, "/api/v1/schools/test/media"))
        .await
        .unwrap();
    assert_eq!(recovered.status(), StatusCode::OK);
}

#[tokio::test(start_paused = true)]
async fn resident_rejection_precedes_body_collection_and_lower_deadline_wins() {
    let writes = Queue::new("write", 1, 1, Duration::from_secs(1));
    let held = writes
        .enter(Instant::now() + Duration::from_secs(2))
        .await
        .unwrap();
    let queued = pending(writes.clone(), Instant::now() + Duration::from_millis(50));
    waiting(&writes, 1).await;
    let admission = Admission {
        writes: writes.clone(),
        ..Default::default()
    };
    let router = Router::new()
        .route(
            "/api/v1/comments",
            post(|_: axum::body::Bytes| async { "collected" }),
        )
        .layer(axum::middleware::from_fn_with_state(admission, admit));
    let body = Body::from_stream(futures_util::stream::poll_fn(
        |_| -> std::task::Poll<Option<Result<axum::body::Bytes, std::io::Error>>> {
            panic!("resident-full rejection must not read the body");
        },
    ));
    let response = router
        .oneshot(
            HttpRequest::post("/api/v1/comments")
                .header("content-type", "application/json")
                .body(body)
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
    tokio::time::advance(Duration::from_millis(50)).await;
    let error = queued.await.unwrap().err().unwrap();
    assert_eq!(error.reason, "request_timeout");
    assert!(matches!(error.error, crate::business::Error::Unavailable));
    drop(held);
    assert_eq!(writes.counts(), (0, 0, 0));
}

#[tokio::test(start_paused = true)]
async fn cancelling_executing_request_reclaims_both_permits() {
    let reads = Queue::new("read", 1, 1, Duration::from_secs(1));
    let admission = Admission {
        reads: reads.clone(),
        ..Default::default()
    };
    let (started, observed) = tokio::sync::oneshot::channel();
    let started = Arc::new(std::sync::Mutex::new(Some(started)));
    let router = Router::new()
        .route(
            "/api/v1/items",
            get(move || {
                let started = started.clone();
                async move {
                    started.lock().unwrap().take().unwrap().send(()).unwrap();
                    std::future::pending::<String>().await
                }
            }),
        )
        .layer(axum::middleware::from_fn_with_state(admission, admit));
    let executing = tokio::spawn(async move {
        router
            .oneshot(request(Method::GET, "/api/v1/items"))
            .await
            .unwrap()
    });
    observed.await.unwrap();
    assert_eq!(reads.counts(), (1, 1, 0));
    executing.abort();
    assert!(matches!(executing.await, Err(error) if error.is_cancelled()));
    assert_eq!(reads.counts(), (0, 0, 0));
}

#[test]
fn content_type_never_changes_the_workload_class_or_bypasses_named_upload_protection() {
    for content_type in [
        "application/json",
        "application/vnd.api+json",
        "application/octet-stream",
    ] {
        let request = HttpRequest::post("/ignored")
            .header("content-type", content_type)
            .body(Body::empty())
            .unwrap();
        let comment = Policy::for_request(&request, "/api/v1/schools/{school}/posts/{id}/comments");
        assert_eq!(comment.class, "write");
        let avatar = Policy::for_request(&request, "/api/v1/avatar-assets");
        assert_eq!(avatar.class, "other");
        assert!(avatar.upload);
        let media = Policy::for_request(&request, "/api/v1/schools/{school}/media");
        assert_eq!(media.class, "media");
        assert!(media.upload);
    }
}

#[tokio::test(start_paused = true)]
async fn a_permit_becoming_ready_at_queue_deadline_does_not_extend_wait_budget() {
    let queue = Queue::new("read", 1, 1, Duration::from_millis(150));
    let deadline = Instant::now() + Duration::from_secs(1);
    let held = queue.enter(deadline).await.unwrap();
    let queued = pending(queue.clone(), deadline);
    waiting(&queue, 1).await;
    tokio::time::advance(Duration::from_millis(150)).await;
    drop(held);
    let error = queued.await.unwrap().err().unwrap();
    assert_eq!(error.reason, "queue_timeout");
    assert_eq!(queue.counts(), (0, 0, 0));
}
