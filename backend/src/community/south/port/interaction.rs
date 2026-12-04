use crate::business::Actor;
use crate::business::Result;
use serde_json::Value;
use uuid::Uuid;

pub trait InteractionStore: Clone + Send + Sync + 'static {
    fn interaction_state(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
    ) -> impl std::future::Future<
        Output = Result<crate::community::domain::interaction::PostInteractionState>,
    > + Send;
    fn react(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        kind: &str,
        add: bool,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
    fn reactions(
        &self,
        a: &Actor,
        s: Uuid,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn follow(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        add: bool,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
    fn follows(
        &self,
        a: &Actor,
        s: Uuid,
        search: Option<&str>,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
}
