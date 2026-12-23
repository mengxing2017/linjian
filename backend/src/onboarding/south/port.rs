use crate::{
    business::Result,
    onboarding::domain::{Command, CommandOutcome},
};
use serde_json::Value;
pub trait Store: Clone + Send + Sync {
    fn upload_avatar(
        &self,
        ticket: &str,
        bytes: Vec<u8>,
        key: uuid::Uuid,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> impl Future<Output = Result<Value>> + Send;
    fn start(&self, app: &str, openid: &str) -> impl Future<Output = Result<Value>> + Send;
    fn command(
        &self,
        action: &str,
        input: Command,
    ) -> impl Future<Output = Result<CommandOutcome>> + Send;
    fn schools(&self, query: &str, page: i64) -> impl Future<Output = Result<Vec<Value>>> + Send;
}
