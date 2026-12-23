use crate::{
    business::{Actor, Result, require},
    miniapp_users::{domain::*, south::port::ManagementStore},
};
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R: ManagementStore>(R);
impl<R: ManagementStore> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
    pub async fn list(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        query: &Query,
    ) -> Result<Vec<UserView>> {
        self.0.list(actor, school, query).await
    }
    pub async fn detail(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        account: Uuid,
    ) -> Result<UserView> {
        self.0.detail(actor, school, account).await
    }
    pub async fn status(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        account: Uuid,
        input: StatusInput,
    ) -> Result<()> {
        require(
            input.operation.is_some() || input.status != "banned",
            "请刷新后台并选择封禁时长",
        )?;
        self.0.status(actor, school, account, input).await
    }
    pub async fn platform_mobile(
        &self,
        actor: &Actor,
        account: Uuid,
        input: MobileInput,
    ) -> Result<()> {
        self.0.platform_mobile(actor, account, input).await
    }
    pub async fn school(&self, actor: &Actor, account: Uuid, input: SchoolInput) -> Result<()> {
        self.0.school(actor, account, input).await
    }
}
