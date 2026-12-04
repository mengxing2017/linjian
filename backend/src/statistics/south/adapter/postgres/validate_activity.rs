use super::*;

impl Repository {
    pub(super) async fn validate_activity(&self, a: &Actor, v: &ActivityInput) -> Result<()> {
        if a.is_admin_browser() {
            return Err(Error::Forbidden);
        }
        v.validate()?;
        a.authorize(v.school_id, "member")?;
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(v.school_id)
            .await?;
        if let Some(id) = v.post_id {
            let visible:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM posts WHERE id=$1 AND school_id=$2 AND visibility<>'deleted' AND (author_id=$3 OR (audience='public' AND audit_status='approved' AND visibility='visible')))").bind(id).bind(v.school_id).bind(a.id).fetch_one(&self.0).await?;
            if !visible {
                return Err(Error::NotFound);
            }
        }
        let conflict:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM statistics_activity_events WHERE event_id=$1 AND (account_id<>$2 OR school_id IS DISTINCT FROM $3 OR kind<>$4 OR post_id IS DISTINCT FROM $5))").bind(v.event_id).bind(a.id).bind(v.school_id).bind(&v.kind).bind(v.post_id).fetch_one(&self.0).await?;
        if conflict {
            return Err(Error::Conflict);
        }
        Ok(())
    }
}
