use crate::source_access::{domain::*, south::port::SourceVerifier};
use serde_json::{Value, json};
use uuid::Uuid;

#[derive(Clone, Copy)]
pub struct HttpVerifier;
impl SourceVerifier for HttpVerifier {
    async fn check(
        &self,
        origin: &str,
        key: &str,
        secret_text: &str,
        path: &str,
        route: Option<&str>,
    ) -> Result<Value> {
        check(origin, key, secret_text, path, route).await
    }
}
#[tracing::instrument(skip_all, fields(path), err(Debug))]
async fn check(
    origin: &str,
    key: &str,
    secret_text: &str,
    path: &str,
    route: Option<&str>,
) -> Result<Value> {
    let id = Uuid::new_v4();
    let doc = json!({"data":{"type":if path.ends_with("source-authentications"){"source-authentications"}else{"source-route-checks"},"id":id,"attributes":{"route_id":route}}});
    let body = serde_json::to_vec(&doc).map_err(|_| Fault("invalid_request"))?;
    let mut response = request(origin, key, secret_text, "POST", path, id, &body).await?;
    if !response.status().is_success() {
        tracing::warn!(
            upstream_status = response.status().as_u16(),
            request_id = %id,
            "WeKeeper rejected source verification request"
        );
        return Err(Fault("authentication_failed"));
    }
    ensure(
        response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.split(';').next() == Some(MEDIA_TYPE)),
        "protocol_error",
    )?;
    const MAX_RESPONSE_BYTES: usize = 32 * 1024;
    ensure(
        response
            .content_length()
            .is_none_or(|size| size <= MAX_RESPONSE_BYTES as u64),
        "protocol_error",
    )?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| Fault("protocol_error"))?
    {
        ensure(
            chunk.len() <= MAX_RESPONSE_BYTES.saturating_sub(bytes.len()),
            "protocol_error",
        )?;
        bytes.extend_from_slice(&chunk);
    }
    let doc: Value = serde_json::from_slice(&bytes).map_err(|_| Fault("protocol_error"))?;
    ensure(
        doc["data"]["id"] == id.to_string()
            && doc["data"]["type"]
                == if path.ends_with("source-authentications") {
                    "source-authentications"
                } else {
                    "source-route-checks"
                },
        "protocol_error",
    )?;
    Ok(doc["data"]["attributes"].clone())
}
pub(crate) async fn request(
    base: &str,
    key: &str,
    secret_text: &str,
    method: &str,
    path: &str,
    id: Uuid,
    body: &[u8],
) -> Result<reqwest::Response> {
    let u = origin(base)?;
    ensure(
        u.origin().ascii_serialization() == base
            && path.starts_with("/api/v2/")
            && !path.contains(['?', '#']),
        "invalid_request",
    )?;
    let nonce = Uuid::new_v4().to_string();
    let timestamp = chrono::Utc::now().timestamp().to_string();
    let signature = sign(
        &secret(secret_text)?,
        &canonical(key, method, path, &timestamp, &nonce, &id.to_string(), body),
    );
    static CLIENT: std::sync::OnceLock<std::result::Result<reqwest::Client, ()>> =
        std::sync::OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(10))
                .redirect(reqwest::redirect::Policy::none())
                .pool_max_idle_per_host(2)
                .build()
                .map_err(|_| ())
        })
        .as_ref()
        .map_err(|_| {
            tracing::error!("failed to build WeKeeper HTTP client");
            Fault("temporarily_unavailable")
        })?
        .request(
            if method == "POST" {
                reqwest::Method::POST
            } else {
                reqwest::Method::GET
            },
            format!("{base}{path}"),
        )
        .header("content-type", MEDIA_TYPE)
        .header("accept", MEDIA_TYPE)
        .header("x-source-version", "2")
        .header("x-request-id", id.to_string())
        .header("x-source-key-id", key)
        .header("x-source-timestamp", timestamp)
        .header("x-source-nonce", nonce)
        .header("idempotency-key", id.to_string())
        .header("x-source-signature", signature)
        .body(body.to_vec())
        .send()
        .await
        .map_err(|error| {
            // Never log the raw error, request headers, signature or response body.
            tracing::warn!(
                path,
                request_id = %id,
                timeout = error.is_timeout(),
                connect = error.is_connect(),
                request = error.is_request(),
                body = error.is_body(),
                "WeKeeper HTTP request failed"
            );
            Fault("temporarily_unavailable")
        })
}
