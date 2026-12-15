use crate::business::Actor;
use crate::business::Result;
use crate::community::domain::PostInput;
use crate::community::domain::post_management::PinPostInput;
use crate::community::domain::post_management::PostManagementFilters;
use crate::community::domain::post_management::PostManagementPage;
use crate::community::domain::post_management::PostManagementView;
use crate::community::domain::post_management::ReorderPostsInput;
use crate::community::domain::post_management::SetAdminAuthorOnlyInput;
use crate::community::domain::post_management::SetPostStatusInput;
use uuid::Uuid;

pub trait PostManagementStore: Clone + Send + Sync + 'static {
    fn management_list(
        &self,
        a: &Actor,
        s: Uuid,
        f: PostManagementFilters,
    ) -> impl std::future::Future<Output = Result<PostManagementPage>> + Send;
    fn management_detail(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<PostManagementView>> + Send;
    fn management_write(
        &self,
        a: &Actor,
        s: Uuid,
        id: Option<Uuid>,
        v: PostInput,
    ) -> impl std::future::Future<Output = Result<PostManagementView>> + Send;
    fn management_pin(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: PinPostInput,
    ) -> impl std::future::Future<Output = Result<PostManagementView>> + Send;
    fn management_status(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: SetPostStatusInput,
    ) -> impl std::future::Future<Output = Result<PostManagementView>> + Send;
    fn management_author_only(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        input: SetAdminAuthorOnlyInput,
    ) -> impl std::future::Future<Output = Result<PostManagementView>> + Send;
    fn management_delete(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        revision: i64,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
    fn management_reorder(
        &self,
        a: &Actor,
        s: Uuid,
        v: ReorderPostsInput,
    ) -> impl std::future::Future<Output = Result<i64>> + Send;
}
