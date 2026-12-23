use crate::{
    business::{Actor, Result, require, text},
    identity::{domain::cancellation::*, south::port::lifecycle::LifecycleStore},
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R: LifecycleStore>(R);

impl<R: LifecycleStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }

    pub async fn cleanup_requests(
        &self,
        actor: &Actor,
        query: GovernanceQuery,
    ) -> Result<Vec<Value>> {
        actor.platform()?;
        query.validate(false)?;
        self.0.cleanup_requests(actor, &query).await
    }
    pub async fn challenge(&self, actor: &Actor, app: &str, openid: &str) -> Result<Value> {
        require_miniapp(actor)?;
        self.0.challenge(actor, app, openid).await
    }
    pub async fn cancel(&self, actor: &Actor, input: CancelInput) -> Result<Value> {
        require_miniapp(actor)?;
        input.validate()?;
        self.0.cancel(actor, &input).await
    }
    pub async fn receipt(&self, input: ReceiptInput) -> Result<Value> {
        crate::identity::domain::miniapp::validate_secret(&input.challenge)?;
        self.0.receipt(&input.challenge).await
    }
    pub async fn blocks(&self, actor: &Actor, query: GovernanceQuery) -> Result<Vec<Value>> {
        actor.platform()?;
        query.validate(true)?;
        self.0.blocks(actor, &query).await
    }
    pub async fn create_block(&self, actor: &Actor, input: BlockInput) -> Result<Value> {
        actor.platform()?;
        text(&input.reason, 1, 500)?;
        require(
            input.confirmation_text.trim() == "确认禁止注册",
            "请输入确认禁止注册",
        )?;
        self.0.create_block(actor, &input).await
    }
    pub async fn revoke_block(&self, actor: &Actor, id: Uuid, input: RevokeInput) -> Result<()> {
        actor.platform()?;
        input.validate()?;
        self.0.revoke_block(actor, id, &input).await
    }
}
