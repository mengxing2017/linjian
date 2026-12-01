use crate::{
    business::Result,
    identity::domain::captcha::{Consumed, Generated},
};
use chrono::{DateTime, Utc};

pub trait Generator: Clone + Send + Sync + 'static {
    fn generate(&self, origin: &str) -> Result<Generated>;
    fn render(&self, origin: &str) -> impl std::future::Future<Output = Result<Generated>> + Send;
}

pub trait Store: Clone + Send + Sync + 'static {
    fn issue_captcha(
        &self,
        token: &str,
        answer: &str,
        origin: &str,
    ) -> impl std::future::Future<Output = Result<DateTime<Utc>>> + Send;
    fn consume_captcha(
        &self,
        token: &str,
        origin: &str,
    ) -> impl std::future::Future<Output = Result<Option<Consumed>>> + Send;
    fn captcha_limit(
        &self,
        purpose: &str,
        subject: &str,
        limit: i64,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
}
