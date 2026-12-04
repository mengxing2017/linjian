use super::*;
use crate::community::{
    domain::content_preference::ContentTarget, south::port::ContentPreferenceStore,
};
fn table(target: ContentTarget) -> (&'static str, &'static str) {
    match target {
        ContentTarget::Post => ("post_content_preferences", "post_id"),
        ContentTarget::Comment => ("comment_content_preferences", "comment_id"),
    }
}
impl Repository {
    pub(super) async fn post_disliked(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
    ) -> Result<bool> {
        Ok(sqlx::query_scalar("SELECT linjian_post_disliked($1,$2,$3)")
            .bind(school)
            .bind(post)
            .bind(actor.id)
            .fetch_one(&self.0)
            .await?)
    }
    pub(super) async fn readable_preference_target(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        id: Uuid,
    ) -> Result<Uuid> {
        let author:Option<Uuid> = match target {
   ContentTarget::Post => sqlx::query_scalar("SELECT p.author_id FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.school_id=$1 AND p.id=$2 AND p.visibility='visible' AND p.audit_status='approved' AND a.lifecycle_state='active'").bind(school).bind(id).fetch_optional(&self.0).await?,
   ContentTarget::Comment => sqlx::query_scalar("SELECT c.author_id FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id JOIN accounts a ON a.id=p.author_id WHERE c.school_id=$1 AND c.id=$2 AND c.audit_status='approved' AND linjian_comment_publicly_readable(c,$3) AND p.visibility='visible' AND p.audit_status='approved' AND a.lifecycle_state='active' AND NOT linjian_post_disliked(p.school_id,p.id,$3)").bind(school).bind(id).bind(actor.id).fetch_optional(&self.0).await?,
  };
        author.ok_or(Error::NotFound)
    }
}
impl ContentPreferenceStore for Repository {
    async fn content_preference(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        id: Uuid,
    ) -> Result<Value> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(school)
            .await?;
        let (table, column) = table(target);
        let existing:Option<Value>=sqlx::query_scalar(&format!("SELECT jsonb_build_object('id',id,'school_id',school_id,'target_type',$4::text,'target_id',{column},'disliked',true,'created_at',created_at) FROM {table} WHERE school_id=$1 AND account_id=$2 AND {column}=$3"))
   .bind(school).bind(actor.id).bind(id).bind(target.as_str()).fetch_optional(&self.0).await?;
        if let Some(value) = existing {
            return Ok(value);
        }
        match target {
            ContentTarget::Post => {
                let readable:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM posts p WHERE p.school_id=$1 AND p.id=$2 AND p.visibility<>'deleted' AND ($4 OR p.author_id=$3 OR (p.visibility='visible' AND p.audit_status='approved')))")
                    .bind(school).bind(id).bind(actor.id).bind(actor.has_permission(school,"content.post.read")).fetch_one(&self.0).await?;
                if !readable {
                    return Err(Error::NotFound);
                }
            }
            ContentTarget::Comment => {
                self.readable_preference_target(actor, school, target, id)
                    .await?;
            }
        }
        Ok(
            json!({"id":id,"school_id":school,"target_type":target.as_str(),"target_id":id,"disliked":false}),
        )
    }
    async fn set_content_preference(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        id: Uuid,
        active: bool,
    ) -> Result<Value> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(school)
            .await?;
        let mut tx = self.0.begin().await?;
        // Fence cancellation and school membership changes without any public-action prerequisite.
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, actor, school).await?;
        let (table, column) = table(target);
        if active {
            let author = self
                .readable_preference_target(actor, school, target, id)
                .await?;
            require(author != actor.id, "不能屏蔽自己的内容")?;
            sqlx::query(&format!("INSERT INTO {table}(school_id,account_id,{column}) VALUES($1,$2,$3) ON CONFLICT(school_id,account_id,{column}) DO NOTHING"))
    .bind(school).bind(actor.id).bind(id).execute(&mut *tx).await?;
            tx.commit().await?;
            self.content_preference(actor, school, target, id).await
        } else {
            sqlx::query(&format!(
                "DELETE FROM {table} WHERE school_id=$1 AND account_id=$2 AND {column}=$3"
            ))
            .bind(school)
            .bind(actor.id)
            .bind(id)
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            Ok(
                json!({"id":id,"school_id":school,"target_type":target.as_str(),"target_id":id,"disliked":false}),
            )
        }
    }
    async fn content_preferences(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        page: Page,
    ) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(school)
            .await?;
        let (limit, offset) = page.fetch_bounds()?;
        let (table, column) = table(target);
        let available = match target {
            ContentTarget::Post => {
                "EXISTS(SELECT 1 FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.school_id=pref.school_id AND p.id=pref.post_id AND p.visibility='visible' AND p.audit_status='approved' AND a.lifecycle_state='active')"
            }
            ContentTarget::Comment => {
                "EXISTS(SELECT 1 FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id JOIN accounts a ON a.id=p.author_id WHERE c.school_id=pref.school_id AND c.id=pref.comment_id AND c.audit_status='approved' AND linjian_comment_publicly_readable(c,$2) AND p.visibility='visible' AND p.audit_status='approved' AND a.lifecycle_state='active' AND NOT linjian_post_disliked(p.school_id,p.id,$2))"
            }
        };
        Ok(sqlx::query_scalar(&format!("SELECT jsonb_build_object('id',id,'school_id',school_id,'target_type',$3::text,'target_id',{column},'disliked',true,'created_at',created_at,'available',({available})) FROM {table} pref WHERE school_id=$1 AND account_id=$2 ORDER BY created_at DESC,id DESC LIMIT $4 OFFSET $5"))
   .bind(school).bind(actor.id).bind(target.as_str()).bind(limit).bind(offset).fetch_all(&self.0).await?)
    }
}
