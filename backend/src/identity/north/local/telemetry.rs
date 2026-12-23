use crate::business::{Error, Result};
pub(super) async fn login_stage<T>(
    stage: &'static str,
    work: impl std::future::Future<Output = Result<T>>,
) -> Result<T> {
    use tracing::Instrument;
    async move {
        let started = std::time::Instant::now();
        let result = work.await;
        record_session_result(stage, started, &result);
        result
    }
    .instrument(tracing::info_span!("admin_login", stage))
    .await
}
pub(super) fn record_session_result<T>(
    stage: &'static str,
    started: std::time::Instant,
    result: &Result<T>,
) {
    let outcome = match result {
        Ok(_) => "success",
        Err(Error::SessionRevoked) => "revoked",
        Err(Error::RefreshReused) => "reused",
        Err(Error::RefreshExpired) => "expired",
        Err(Error::MiniappBanned | Error::MiniappBannedUntil(_)) => "banned",
        Err(Error::SchoolUnavailable | Error::Forbidden) => "scope_unavailable",
        Err(Error::Unauthorized) => "invalid",
        Err(Error::Database(_)) => "database_failed",
        Err(Error::Unavailable) => "unavailable",
        Err(Error::CaptchaRateLimited(_) | Error::RateLimited) => "rate_limited",
        Err(_) => "failed",
    };
    tracing::info!(
        stage,
        outcome,
        elapsed_ms = started.elapsed().as_millis() as u64
    );
}
