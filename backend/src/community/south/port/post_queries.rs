use crate::business::Actor;
use crate::business::Page;
use crate::business::Result;
use serde_json::Value;
use uuid::Uuid;

pub trait PostQueries: Clone + Send + Sync + 'static {
    fn post_summaries(
        &self,
        actor: &Actor,
        school: Uuid,
        page: Page,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn hot_posts(
        &self,
        actor: &Actor,
        school: Uuid,
        query: crate::community::domain::hot_posts::HotPostsQuery,
        policy: crate::community::domain::hot_posts::HotPostPolicy,
    ) -> impl std::future::Future<
        Output = Result<crate::community::domain::hot_posts::HotPostsResult>,
    > + Send;
    fn posts(
        &self,
        a: &Actor,
        s: Uuid,
        p: Page,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn detail(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
}
