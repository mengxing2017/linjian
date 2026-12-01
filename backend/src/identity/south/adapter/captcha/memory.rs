use super::Engine;
use crate::{
    business::{Error, Result},
    identity::{
        domain::captcha::{Consumed, TTL_SECONDS},
        south::port::captcha::Store,
    },
};
use chrono::{DateTime, Utc};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

const MAX_CHALLENGES: usize = 4096;
const MAX_RATE_KEYS: usize = 8192;

struct Challenge {
    answer: String,
    origin: String,
    expires: Instant,
}

struct Rate {
    attempts: i64,
    expires: Instant,
}

#[derive(Default)]
pub(super) struct State {
    challenges: HashMap<String, Challenge>,
    rates: HashMap<(String, String), Rate>,
}

impl State {
    pub(super) fn cleanup(&mut self) {
        let now = Instant::now();
        self.challenges.retain(|_, value| value.expires > now);
        self.rates.retain(|_, value| value.expires > now);
    }
}

impl Store for Engine {
    async fn issue_captcha(
        &self,
        token: &str,
        answer: &str,
        origin: &str,
    ) -> Result<DateTime<Utc>> {
        let mut state = self.state.lock().map_err(|_| Error::Unavailable)?;
        state.cleanup();
        if state.challenges.len() >= MAX_CHALLENGES {
            return Err(Error::CaptchaRateLimited(1));
        }
        state.challenges.insert(
            token.to_owned(),
            Challenge {
                answer: answer.to_owned(),
                origin: origin.to_owned(),
                expires: Instant::now() + Duration::from_secs(TTL_SECONDS as u64),
            },
        );
        Ok(Utc::now() + chrono::Duration::seconds(TTL_SECONDS))
    }

    async fn consume_captcha(&self, token: &str, origin: &str) -> Result<Option<Consumed>> {
        let mut state = self.state.lock().map_err(|_| Error::Unavailable)?;
        if !state
            .challenges
            .get(token)
            .is_some_and(|value| value.origin == origin)
        {
            return Ok(None);
        }
        Ok(state.challenges.remove(token).map(|value| Consumed {
            answer: value.answer,
            expired: value.expires <= Instant::now(),
        }))
    }

    async fn captcha_limit(&self, purpose: &str, subject: &str, limit: i64) -> Result<()> {
        let mut state = self.state.lock().map_err(|_| Error::Unavailable)?;
        state.cleanup();
        let key = (purpose.to_owned(), subject.to_owned());
        if !state.rates.contains_key(&key) && state.rates.len() >= MAX_RATE_KEYS {
            return Err(Error::CaptchaRateLimited(60));
        }
        let rate = state.rates.entry(key).or_insert_with(|| Rate {
            attempts: 0,
            expires: Instant::now() + Duration::from_secs(60),
        });
        if rate.attempts >= limit {
            return Err(Error::CaptchaRateLimited(
                rate.expires
                    .saturating_duration_since(Instant::now())
                    .as_secs()
                    + 1,
            ));
        }
        rate.attempts += 1;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::identity::north::local::captcha::verify;

    #[tokio::test]
    async fn consumes_once_even_for_wrong_missing_or_malformed_answers() {
        let token = "a".repeat(64);
        for code in [None, Some(""), Some("invalid"), Some("A7K8"), Some("a7k9")] {
            let engine = Engine::default();
            engine
                .issue_captcha(&token, "A7K9", "origin")
                .await
                .unwrap();
            assert!(
                engine
                    .consume_captcha(&token, "other")
                    .await
                    .unwrap()
                    .is_none()
            );
            assert_eq!(
                verify(&engine, Some(&token), code, "origin").await.is_ok(),
                code == Some("a7k9")
            );
            assert!(matches!(
                verify(&engine, Some(&token), Some("A7K9"), "origin").await,
                Err(Error::CaptchaInvalid)
            ));
        }
    }

    #[tokio::test]
    async fn shared_clones_consume_atomically_and_instances_are_independent() {
        let engine = Engine::default();
        let clone = engine.clone();
        let token = "a".repeat(64);
        engine
            .issue_captcha(&token, "A7K9", "origin")
            .await
            .unwrap();
        assert!(
            Engine::default()
                .consume_captcha(&token, "origin")
                .await
                .unwrap()
                .is_none()
        );
        let (first, second) = tokio::join!(
            verify(&engine, Some(&token), Some("A7K9"), "origin"),
            verify(&clone, Some(&token), Some("A7K9"), "origin")
        );
        assert_eq!(usize::from(first.is_ok()) + usize::from(second.is_ok()), 1);
    }

    #[tokio::test]
    async fn expires_cleans_and_bounds_transient_state() {
        let engine = Engine::default();
        let token = "a".repeat(64);
        engine
            .issue_captcha(&token, "A7K9", "origin")
            .await
            .unwrap();
        engine
            .state
            .lock()
            .unwrap()
            .challenges
            .get_mut(&token)
            .unwrap()
            .expires = Instant::now();
        assert!(matches!(
            verify(&engine, Some(&token), Some("A7K9"), "origin").await,
            Err(Error::CaptchaExpired)
        ));
        for index in 0..MAX_CHALLENGES {
            engine
                .issue_captcha(&index.to_string(), "A7K9", "origin")
                .await
                .unwrap();
        }
        assert!(matches!(
            engine.issue_captcha("full", "A7K9", "origin").await,
            Err(Error::CaptchaRateLimited(_))
        ));
        for value in engine.state.lock().unwrap().challenges.values_mut() {
            value.expires = Instant::now();
        }
        engine.cleanup().unwrap();
        assert!(engine.state.lock().unwrap().challenges.is_empty());
        engine
            .issue_captcha(&token, "A7K9", "origin")
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn rate_limits_are_atomic_bounded_and_expire() {
        let engine = Engine::default();
        let (first, second) = tokio::join!(
            engine.captcha_limit("issue", "peer", 1),
            engine.captcha_limit("issue", "peer", 1)
        );
        assert_eq!(usize::from(first.is_ok()) + usize::from(second.is_ok()), 1);
        for value in engine.state.lock().unwrap().rates.values_mut() {
            value.expires = Instant::now();
        }
        engine.captcha_limit("issue", "peer", 1).await.unwrap();
        for index in 1..MAX_RATE_KEYS {
            engine
                .captcha_limit("issue", &index.to_string(), 1)
                .await
                .unwrap();
        }
        assert!(matches!(
            engine.captcha_limit("issue", "full", 1).await,
            Err(Error::CaptchaRateLimited(_))
        ));
    }
}
