use crate::business::Actor;
use crate::business::Result;
use crate::business::require;
use crate::community::south::port::InteractionStore;
use serde_json::Value;
use uuid::Uuid;

impl<R: InteractionStore> Service<R> {
    pub async fn interaction_state(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
    ) -> Result<crate::community::domain::interaction::PostInteractionState> {
        actor.authorize(school, "member")?;
        self.0.interaction_state(actor, school, post).await
    }
    pub async fn react(&self, a: &Actor, s: Uuid, id: Uuid, kind: &str, add: bool) -> Result<()> {
        a.authorize(s, "member")?;
        require(["like", "collect"].contains(&kind), "互动类型无效")?;
        self.0.react(a, s, id, kind, add).await
    }
    pub async fn reactions(&self, a: &Actor, s: Uuid) -> Result<Vec<Value>> {
        a.authorize(s, "member")?;
        self.0.reactions(a, s).await
    }
    pub async fn follow(&self, a: &Actor, s: Uuid, id: Uuid, add: bool) -> Result<()> {
        a.authorize(s, "member")?;
        require(a.id != id, "不能关注自己")?;
        self.0.follow(a, s, id, add).await
    }
    pub async fn follows(&self, a: &Actor, s: Uuid, search: Option<&str>) -> Result<Vec<Value>> {
        a.authorize(s, "member")?;
        let search = crate::community::domain::post_search::normalize(search)?;
        self.0.follows(a, s, search.as_deref()).await
    }
}

#[derive(Clone)]
pub struct Service<R>(R);

impl<R> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
}
