use super::*;

impl crate::community::south::port::PostCommands for Repository {
    async fn create(&self, a: &Actor, s: Uuid, v: PostInput) -> Result<Value> {
        Repository::create(self, a, s, v).await
    }
    async fn update(&self, a: &Actor, s: Uuid, id: Uuid, v: PostInput) -> Result<Value> {
        Repository::update(self, a, s, id, v).await
    }
    async fn delete_post(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
        revision: i64,
    ) -> Result<()> {
        Repository::delete_post(self, actor, school, post, revision).await
    }
}

impl Repository {
    async fn with_author_avatar(&self, mut item: Value, school: Uuid) -> Result<Value> {
        let fields: Value = sqlx::query_scalar("SELECT linjian_author_avatar($1,$2,'posts',$3)")
            .bind(crate::business::uuid(&item, "author_id")?)
            .bind(school)
            .bind(crate::business::uuid(&item, "id")?)
            .fetch_one(&self.0)
            .await?;
        item.as_object_mut()
            .ok_or(Error::Unavailable)?
            .extend(fields.as_object().ok_or(Error::Unavailable)?.clone());
        Ok(item)
    }
    pub async fn create(&self, a: &Actor, s: Uuid, v: PostInput) -> Result<Value> {
        if a.is_admin_browser() {
            a.platform()?;
        }
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        if a.has_permission(s, "content.post.edit") {
            post_management::guard(&mut tx, a, s, false).await?;
        } else {
            crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        }
        crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, a).await?;
        let item = post_content::create(&mut tx, a, s, v).await?;
        tx.commit().await?;
        self.with_author_avatar(item, s).await
    }
    pub async fn update(&self, a: &Actor, s: Uuid, id: Uuid, v: PostInput) -> Result<Value> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        if a.is_admin_browser() {
            crate::schools::south::adapter::postgres::permissions::authorize(
                &mut tx,
                a,
                s,
                "content.post.edit",
            )
            .await?;
            post_management::guard(&mut tx, a, s, false).await?;
        } else {
            crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        }
        crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, a).await?;
        let item = post_content::update(&mut tx, a, s, id, v).await?;
        tx.commit().await?;
        self.with_author_avatar(item, s).await
    }
    pub async fn delete_post(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
        revision: i64,
    ) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, actor, school).await?;
        let current = post_management::locked(&mut tx, school, post, revision).await?;
        if crate::business::uuid(&current, "author_id")? != actor.id {
            return Err(Error::Forbidden);
        }
        post_management::change(
            &mut tx,
            actor,
            (school, post),
            revision,
            Some("deleted"),
            Some(false),
            "",
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
