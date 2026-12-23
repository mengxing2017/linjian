use super::*;

impl FromRequestParts<Application> for Actor {
    type Rejection = Error;
    async fn from_request_parts(parts: &mut Parts, state: &Application) -> Result<Self> {
        let (token, kind) = credentials(&parts.headers)?;
        let mut actor = crate::http::home_reads::stage(
            parts.uri.path(),
            "authenticate",
            state.request_auth.authenticate(token, kind),
        )
        .await?;
        let segments: Vec<_> = parts
            .uri
            .path()
            .trim_start_matches('/')
            .split('/')
            .collect();
        if segments.get(0..3) == Some(&["api", "v1", "schools"][..])
            && let Some(id) = segments.get(3).and_then(|id| id.parse::<Uuid>().ok())
        {
            let entity = segments.len() == 4;
            let artwork = segments.get(4) == Some(&"resource-artwork");
            let statistics = segments.get(4) == Some(&"statistics");
            if !(actor.is_admin_browser()
                && actor.platform_admin
                && (entity || artwork || statistics))
            {
                crate::http::home_reads::stage(
                    parts.uri.path(),
                    "school_guard",
                    state.schools.require_active(id),
                )
                .await?;
            }
        }
        actor.request_id = parts
            .headers
            .get("x-request-id")
            .and_then(|x| x.to_str().ok())
            .unwrap_or("")
            .chars()
            .take(64)
            .collect();
        if actor.is_admin_browser() && !matches!(parts.method.as_str(), "GET" | "HEAD" | "OPTIONS")
        {
            let origin = check_origin(&parts.headers, state)?;
            if actor.login_origin.as_deref() != Some(origin.as_str()) {
                return Err(Error::Forbidden);
            }
            if parts
                .headers
                .get("x-csrf-token")
                .and_then(|v| v.to_str().ok())
                != Some(actor.csrf.as_str())
            {
                return Err(Error::Forbidden);
            }
        }
        Ok(actor)
    }
}

fn credentials(headers: &HeaderMap) -> Result<(&str, SessionKind)> {
    let mut cookies = headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|value| value.trim().strip_prefix("linjian_session="));
    let cookie = cookies.next();
    if cookies.next().is_some() || headers.get_all(header::AUTHORIZATION).iter().count() > 1 {
        return Err(Error::Unauthorized);
    }
    if let Some(value) = headers.get(header::AUTHORIZATION) {
        if cookie.is_some() {
            return Err(Error::Unauthorized);
        }
        let token = value
            .to_str()
            .ok()
            .and_then(|value| value.strip_prefix("Bearer "))
            .filter(|token| !token.is_empty() && !token.chars().any(char::is_whitespace))
            .ok_or(Error::Unauthorized)?;
        Ok((token, SessionKind::Miniapp))
    } else {
        Ok((
            cookie
                .filter(|token| !token.is_empty())
                .ok_or(Error::Unauthorized)?,
            SessionKind::AdminBrowser,
        ))
    }
}

pub fn check_origin(h: &HeaderMap, a: &Application) -> Result<String> {
    if h.get_all(header::ORIGIN).iter().count() != 1 {
        return Err(Error::Forbidden);
    }
    let origin = h
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .ok_or(Error::Forbidden)?;
    if !a
        .options
        .endpoints
        .allows_admin(origin, a.options.insecure_local_auth)
    {
        return Err(Error::Forbidden);
    }
    crate::config::origins::CanonicalOrigin::parse(origin, a.options.insecure_local_auth)
        .map(|origin| origin.as_str().to_owned())
        .map_err(|_| Error::Forbidden)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credentials_do_not_downgrade_or_mix_identities() {
        let mut headers = HeaderMap::new();
        headers.insert(header::COOKIE, "linjian_session=valid".parse().unwrap());
        assert_eq!(credentials(&headers).unwrap().1, SessionKind::AdminBrowser);
        headers.insert(header::AUTHORIZATION, "Basic invalid".parse().unwrap());
        assert!(credentials(&headers).is_err());
        headers.insert(header::AUTHORIZATION, "Bearer token".parse().unwrap());
        assert!(credentials(&headers).is_err());
        headers.remove(header::COOKIE);
        assert_eq!(
            credentials(&headers).unwrap(),
            ("token", SessionKind::Miniapp)
        );
        headers.append(header::AUTHORIZATION, "Bearer other".parse().unwrap());
        assert!(credentials(&headers).is_err());
    }
}
