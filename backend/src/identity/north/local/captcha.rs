use crate::{
    business::{Error, Result},
    identity::{
        domain::captcha,
        south::port::captcha::{Generator, Store},
    },
};
use serde_json::{Value, json};

pub async fn issue<R: Store, G: Generator>(
    store: &R,
    engine: &G,
    origin: &str,
    address: &str,
) -> Result<Value> {
    store.captcha_limit("issue", address, 30).await?;
    store.captcha_limit("issue-global", "global", 1000).await?;
    let generated = engine.render(origin).await?;
    let expires_at = store
        .issue_captcha(&generated.token, &generated.answer, origin)
        .await?;
    Ok(
        json!({"id": generated.token, "image_data_url": generated.image_data_url, "expires_at": expires_at}),
    )
}

pub async fn verify<R: Store>(
    store: &R,
    token: Option<&str>,
    code: Option<&str>,
    origin: &str,
) -> Result<()> {
    let token = token
        .filter(|value| !value.is_empty())
        .ok_or(Error::CaptchaRequired)?;
    if !captcha::valid_token(token) {
        return Err(Error::CaptchaInvalid);
    }
    let challenge = store
        .consume_captcha(token, origin)
        .await?
        .ok_or(Error::CaptchaInvalid)?;
    if challenge.expired {
        return Err(Error::CaptchaExpired);
    }
    let code = captcha::normalize(code)?;
    if code == challenge.answer {
        Ok(())
    } else {
        Err(Error::CaptchaInvalid)
    }
}
