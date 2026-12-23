use crate::business::{Actor, Result};
use crate::community::domain::post_management::*;
use crate::community::{domain::PostInput, south::port::PostManagementStore};
use uuid::Uuid;

impl<R: PostManagementStore> Service<R> {
    pub async fn management_list(
        &self,
        a: &Actor,
        s: Uuid,
        f: PostManagementFilters,
    ) -> Result<PostManagementPage> {
        a.permission(s, "content.post.read")?;
        f.validate()?;
        self.0.management_list(a, s, f).await
    }
    pub async fn management_detail(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
    ) -> Result<PostManagementView> {
        a.permission(s, "content.post.read")?;
        self.0.management_detail(a, s, id).await
    }
    pub async fn management_write(
        &self,
        a: &Actor,
        s: Uuid,
        id: Option<Uuid>,
        v: PostInput,
    ) -> Result<PostManagementView> {
        a.permission(s, "content.post.edit")?;
        if id.is_none() {
            a.platform()?;
        }
        let v = v.normalized()?;
        v.validate(s)?;
        self.0.management_write(a, s, id, v).await
    }
    pub async fn management_pin(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: PinPostInput,
    ) -> Result<PostManagementView> {
        a.permission(s, "content.post.pin")?;
        self.0.management_pin(a, s, id, v).await
    }
    pub async fn management_status(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: SetPostStatusInput,
    ) -> Result<PostManagementView> {
        a.permission(s, "content.post.visibility")?;
        self.0.management_status(a, s, id, v).await
    }
    pub async fn management_delete(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        revision: i64,
    ) -> Result<()> {
        a.permission(s, "content.post.delete")?;
        self.0.management_delete(a, s, id, revision).await
    }
    pub async fn management_author_only(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        input: SetAdminAuthorOnlyInput,
    ) -> Result<PostManagementView> {
        actor.authorize(school, "admin")?;
        actor.permission(school, "content.post.visibility")?;
        crate::business::require(input.id == id && input.revision > 0, "帖子或版本号无效")?;
        self.0
            .management_author_only(actor, school, id, input)
            .await
    }
    pub async fn management_reorder(
        &self,
        a: &Actor,
        s: Uuid,
        v: ReorderPostsInput,
    ) -> Result<i64> {
        a.permission(s, "content.post.pin")?;
        v.validate()?;
        self.0.management_reorder(a, s, v).await
    }
}

#[derive(Clone)]
pub struct Service<R>(R);

impl<R> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
}
