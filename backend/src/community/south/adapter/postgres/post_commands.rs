use super::*;

impl crate::community::south::port::PostCommands for Repository {
    async fn set_audience(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        input: crate::community::domain::SetPostAudience,
    ) -> Result<Value> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        if input.audience == crate::community::domain::PostAudience::AuthorOnly {
            crate::miniapp_users::south::adapter::postgres::guard_privacy_write(&mut tx, a, s)
                .await?;
        } else {
            crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
            crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, a)
                .await?;
        }
        let current: Value = sqlx::query_scalar("SELECT linjian_post_document(p) FROM posts p WHERE school_id=$1 AND id=$2 AND visibility<>'deleted' AND (author_id=$3 OR $4 OR (linjian_post_public(p))) FOR UPDATE")
            .bind(s).bind(id).bind(a.id).bind(a.has_permission(s,"content.post.read")).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        if crate::business::uuid(&current, "author_id")? != a.id {
            return Err(Error::Forbidden);
        }
        if current["revision"].as_i64() != Some(input.revision) {
            return Err(Error::Conflict);
        }
        let item = change_audience(&mut tx, a, s, id, &current, input.audience.as_str()).await?;
        tx.commit().await?;
        self.with_author_avatar(item, s).await
    }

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
        let held = crate::observability::performance::Stage::new("post_create_hold");
        let checkout = crate::observability::database::Checkout::new("post_transaction");
        let guard = crate::observability::performance::Stage::new("post_create_permissions");
        if a.has_permission(s, "content.post.edit") {
            post_management::guard(&mut tx, a, s, false).await?;
        } else {
            crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        }
        crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, a).await?;
        drop(guard);
        let content = crate::observability::performance::Stage::new("post_create_content");
        let item = post_content::create(&mut tx, a, s, v).await?;
        drop(content);
        crate::observability::database::commit(tx).await?;
        drop(checkout);
        drop(held);
        let _response = crate::observability::performance::Stage::new("post_create_response");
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

pub(super) async fn change_audience(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    a: &Actor,
    s: Uuid,
    id: Uuid,
    current: &Value,
    audience: &str,
) -> Result<Value> {
    if current["audience"] == audience {
        return Ok(current.clone());
    }
    let item: Value = sqlx::query_scalar("UPDATE posts SET audience=$3,revision=revision+1,updated_at=now() WHERE school_id=$1 AND id=$2 RETURNING linjian_post_document(posts)")
        .bind(s).bind(id).bind(audience).fetch_one(&mut **tx).await?;
    crate::audit::south::adapter::postgres::record(tx,a,s,"post.audience.change",id,json!({"from":current["audience"],"to":audience,"previous_revision":current["revision"],"revision":item["revision"]})).await?;
    Ok(item)
}
