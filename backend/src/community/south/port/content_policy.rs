use crate::business::Result;
use uuid::Uuid;

pub trait ContentPolicy: Clone + Send + Sync + 'static {
    fn validate_media(
        &self,
        s: Uuid,
        images: &[String],
    ) -> impl std::future::Future<Output = Result<()>> + Send;
    fn check_words(
        &self,
        s: Uuid,
        content: &str,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
}
