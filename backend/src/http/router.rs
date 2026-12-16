use super::error;
use axum::{
    Router,
    http::{StatusCode, header::HeaderName},
    routing::get,
};
use tower_http::{
    request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer},
    trace::TraceLayer,
};

use crate::{bootstrap::Application, system::north::remote};

async fn not_found() -> axum::response::Response {
    error::response(StatusCode::NOT_FOUND, "not_found", "接口不存在")
}

pub fn app_router(application: Application) -> Router {
    let privacy_pool = application.pool.clone();
    let admission = super::admission::Admission::with_pool(
        application.pool.clone(),
        application.options.http_admission,
        application.options.http_queues,
    );
    let request_id = HeaderName::from_static("x-request-id");
    Router::new()
        .route("/healthz", get(remote::liveness))
        .route("/readyz", get(remote::readiness))
        .route("/api/v1/system", get(remote::system_info))
        .merge(crate::identity::north::remote::router())
        .merge(crate::identity::north::remote::lifecycle::router())
        .merge(crate::statistics::north::remote::router())
.merge(crate::schools::north::remote::router())
.merge(crate::schools::north::remote::permissions::router())
.merge(crate::site::north::remote::router())
.merge(crate::legal_documents::north::remote::router())
.merge(crate::schools::north::home_menu_remote::router())
.merge(crate::schools::north::blocked_words_remote::router())
.merge(crate::schools::north::artwork_remote::router())
.merge(crate::community::north::remote::router())
.merge(crate::direct_messages::north::remote::router())
.merge(crate::community::north::remote::emoji::router())
.merge(crate::community::north::remote::post_seed::router())
.merge(crate::onboarding::north::remote::router())

.merge(crate::media::north::remote::router())
.merge(crate::operations::north::remote::router())
.merge(crate::audit::north::remote::router())
        .merge(crate::source_access::north::remote::router())
        .merge(crate::outbox::north::remote::router())
        .merge(crate::content_publication::north::remote::router())
        .merge(crate::miniapp_users::north::remote::router())
        .merge(crate::school_changes::north::remote::router())
        .merge(crate::verifications::north::remote::router())
        .merge(crate::message_advertisements::north::remote::router())
        .fallback(not_found)
        .with_state(application)
        .layer(axum::middleware::from_fn_with_state(privacy_pool,super::privacy::project))
        .layer(axum::middleware::from_fn(error::normalize_errors))
        .layer(axum::middleware::from_fn_with_state(admission, super::admission::admit))
        .layer(axum::middleware::from_fn(error::log_errors))
        .layer(PropagateRequestIdLayer::new(request_id.clone()))
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(|request: &axum::http::Request<axum::body::Body>| {
                    // Static stages only: never log query strings, request bodies or credentials.
                    let stage = "forum_request";
                    tracing::info_span!("http",method=%request.method(),stage,request_id=?request.headers().get("x-request-id"))
                }),
        )
        .layer(SetRequestIdLayer::new(request_id, MakeRequestUuid))
}
