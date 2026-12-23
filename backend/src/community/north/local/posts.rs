use crate::business::Actor;
use crate::business::Page;
use crate::business::Result;
use crate::community::south::port::PostQueries;
use serde_json::Value;
use uuid::Uuid;

impl<R: PostQueries> Service<R> {
    pub async fn post_summaries(
        &self,
        actor: &Actor,
        school: Uuid,
        mut page: Page,
    ) -> Result<Vec<Value>> {
        actor.authorize(school, "member")?;
        page.search = crate::community::domain::post_search::normalize(page.search.as_deref())?;
        self.0.post_summaries(actor, school, page).await
    }
    pub async fn posts(
        &self,
        a: &Actor,
        s: Uuid,
        mut p: crate::business::Page,
    ) -> Result<Vec<Value>> {
        a.authorize(s, "member")?;
        p.search = crate::community::domain::post_search::normalize(p.search.as_deref())?;
        self.0.posts(a, s, p).await
    }
    pub async fn detail(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<Value> {
        a.authorize(s, "member")?;
        self.0.detail(a, s, id).await
    }
}

#[derive(Clone)]
pub struct Service<R>(R);

impl<R> Service<R> {
    pub fn new(store: R) -> Self {
        Self(store)
    }
}
