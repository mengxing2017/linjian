//! Bounded homepage reads, including work performed outside route handlers.
use crate::business::Result;

pub(crate) fn endpoint(path: &str) -> Option<&'static str> {
    let (school, resource) = path.strip_prefix("/api/v1/schools/")?.split_once('/')?;
    if school.is_empty() {
        return None;
    }
    match resource {
        "post-summaries" => Some("post-summaries"),
        "home-menu" => Some("home-menu"),
        "hot-posts" => Some("hot-posts"),
        _ => None,
    }
}

pub(crate) async fn stage<T>(
    path: &str,
    stage: &'static str,
    work: impl std::future::Future<Output = Result<T>>,
) -> Result<T> {
    let Some(endpoint) = endpoint(path) else {
        return work.await;
    };
    let started = std::time::Instant::now();
    tracing::info!(endpoint, stage, "home read stage started");
    let result = work.await;
    tracing::info!(
        endpoint,
        stage,
        elapsed_ms = started.elapsed().as_millis() as u64,
        succeeded = result.is_ok(),
        "home read stage completed"
    );
    result
}

#[cfg(test)]
mod tests {
    use super::endpoint;

    #[test]
    fn only_exact_school_home_read_routes_are_selected() {
        for resource in ["home-menu", "hot-posts", "post-summaries"] {
            assert_eq!(
                endpoint(&format!("/api/v1/schools/{{school}}/{resource}")),
                Some(resource)
            );
        }
        for path in [
            "/api/v1/accounts/home-menu",
            "/api/v1/schools//home-menu",
            "/api/v1/schools/s/home-menu-tags",
            "/api/v1/schools/s/hot-posts/other",
        ] {
            assert_eq!(endpoint(path), None);
        }
    }
}
