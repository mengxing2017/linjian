use super::*;
use crate::community::{domain::content_preference::ContentTarget, south::port::AuthorAvatarStore};
use crate::media::south::adapter::filesystem::Files;
#[derive(Clone)]
pub struct AuthorAvatarRepository(pub PgPool, pub Files);
impl AuthorAvatarRepository {
    async fn current(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        id: Uuid,
    ) -> Result<(Option<Uuid>, Option<String>)> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(school)
            .await?;
        let author: Uuid = match target {
            ContentTarget::Post => sqlx::query_scalar("SELECT p.author_id FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.school_id=$1 AND p.id=$2 AND a.lifecycle_state='active' AND p.visibility<>'deleted' AND (p.author_id=$3 OR (p.audit_status='approved' AND p.visibility='visible')) AND NOT linjian_post_disliked(p.school_id,p.id,$3)").bind(school).bind(id).bind(actor.id).fetch_optional(&self.0).await?,
            ContentTarget::Comment => sqlx::query_scalar("SELECT c.author_id FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id JOIN accounts a ON a.id=p.author_id WHERE c.school_id=$1 AND c.id=$2 AND p.visibility<>'deleted' AND (p.author_id=$3 OR (p.audit_status='approved' AND p.visibility='visible')) AND a.lifecycle_state='active' AND linjian_comment_readable(c,$3)").bind(school).bind(id).bind(actor.id).fetch_optional(&self.0).await?,
        }.ok_or(Error::NotFound)?;
        sqlx::query_as("SELECT u.avatar_asset_id,u.default_avatar_key FROM miniapp_users u JOIN accounts a ON a.id=u.account_id WHERE u.account_id=$1 AND a.active AND a.lifecycle_state='active' AND u.status='normal' AND (u.avatar_asset_id IS NULL OR EXISTS(SELECT 1 FROM miniapp_avatar_assets x JOIN file_assets f ON f.id=x.id WHERE x.id=u.avatar_asset_id AND x.owner_id=u.account_id AND f.owner_id=u.account_id AND f.purpose='avatar' AND f.state='ready'))").bind(author).fetch_optional(&self.0).await?.ok_or(Error::NotFound)
    }
}
impl AuthorAvatarStore for AuthorAvatarRepository {
    async fn author_avatar(
        &self,
        actor: &Actor,
        school: Uuid,
        target: ContentTarget,
        id: Uuid,
    ) -> Result<(String, Vec<u8>)> {
        let current = self.current(actor, school, target, id).await?;
        let image = if let Some(asset) = current.0 {
            crate::media::south::adapter::postgres::Repository(self.0.clone(), self.1.clone())
                .read(asset)
                .await?
        } else if let Some(key) = &current.1 {
            (
                "image/png".into(),
                crate::media::default_avatars::bytes(key)?.to_vec(),
            )
        } else {
            return Err(Error::NotFound);
        };
        // Recheck after disk IO: a concurrent replacement, revocation or dislike cannot expose old bytes.
        if current != self.current(actor, school, target, id).await? {
            return Err(Error::NotFound);
        }
        Ok(image)
    }
}
