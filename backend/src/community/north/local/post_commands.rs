use crate::business::Actor;
use crate::business::Result;
use crate::business::require;
use crate::community::domain::PostInput;
use crate::community::south::port::{ContentPolicy, PostCommands};
use serde_json::Value;
use uuid::Uuid;

impl<R: PostCommands + ContentPolicy> Service<R> {
    pub async fn create_post(
        &self,
        actor: &Actor,
        school: Uuid,
        input: PostInput,
    ) -> Result<Value> {
        let result = self.post(actor, school, None, input).await?;
        if !actor.is_admin_browser() {
            self.1.record(
                actor.id,
                Some(school),
                "post_create",
                None,
                result["id"].as_str().and_then(|id| id.parse().ok()),
            );
        }
        Ok(result)
    }

    pub async fn post(&self, a: &Actor, s: Uuid, id: Option<Uuid>, v: PostInput) -> Result<Value> {
        a.authorize(s, "member")?;
        let v = v.normalized()?;
        v.validate(s)?;
        self.0
            .check_words(s, &format!("{} {}", v.title, v.content))
            .await?;
        if let Some(id) = id {
            self.0.update(a, s, id, v).await
        } else {
            self.0.create(a, s, v).await
        }
    }
}

impl<R: PostCommands> Service<R> {
    pub async fn set_audience(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
        input: crate::community::domain::SetPostAudience,
    ) -> Result<Value> {
        actor.authorize(school, "member")?;
        require(input.id == post && input.revision > 0, "帖子或版本号无效")?;
        self.0.set_audience(actor, school, post, input).await
    }

    pub async fn delete_post(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
        revision: i64,
    ) -> Result<()> {
        actor.authorize(school, "member")?;
        require(revision > 0, "版本号无效")?;
        self.0.delete_post(actor, school, post, revision).await
    }
}

#[derive(Clone)]
pub struct Service<R>(R, crate::statistics::north::local::Activity);

impl<R> Service<R> {
    pub fn new(store: R, activity: crate::statistics::north::local::Activity) -> Self {
        Self(store, activity)
    }
}
