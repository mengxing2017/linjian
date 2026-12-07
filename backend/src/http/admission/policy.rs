use axum::{extract::Request, http::Method};

pub(super) struct Policy {
    pub class: &'static str,
    pub upload: bool,
    pub heavy: bool,
}

impl Policy {
    pub(super) fn for_request(request: &Request, route: &str) -> Self {
        let read = matches!(
            *request.method(),
            Method::GET | Method::HEAD | Method::OPTIONS
        );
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
        .any(|suffix| route.ends_with(suffix));
        let upload = !read
            && (upload_route
                || !request
                    .headers()
                    .get(axum::http::header::CONTENT_TYPE)
                    .is_some_and(|value| {
                        value.as_bytes().starts_with(b"application/json")
                            || value.as_bytes().starts_with(b"application/vnd.api+json")
                    }));
        let heavy = ["-imports", "post-seed", "operation-reports", "/statistics"]
            .iter()
            .any(|fragment| route.contains(fragment));
        let media = route
            .strip_prefix("/api/v1/schools/")
            .and_then(|path| path.split_once('/'))
            .is_some_and(|(school, resource)| {
                !school.is_empty()
                    && (resource.starts_with("media/")
                        || (upload && resource == "media")
                        || resource.starts_with("media-draft-leases/")
                        || (request.method() == Method::POST && resource == "posts"))
            });
        let class = if route.starts_with("/api/v1/auth/") {
            "login"
        } else if media {
            "media"
        } else if route == "unmatched" || heavy || upload_route {
            "other"
        } else if matches!(*request.method(), Method::GET | Method::HEAD) {
            "read"
        } else if matches!(
            *request.method(),
            Method::POST | Method::PUT | Method::PATCH | Method::DELETE
        ) {
            "write"
        } else {
            "other"
        };
        Self {
            class,
            upload,
            heavy,
        }
    }
}
