use super::*;

impl Repository {
    pub async fn notifications(
        &self,
        a: &Actor,
        s: Uuid,
        page: Page,
        kind: Option<crate::community::domain::notification_query::NotificationKind>,
    ) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        let (limit, offset) = page.fetch_bounds()?;
        let query = format!(
            "SELECT (to_jsonb(n)-'scope'-'payload')||jsonb_build_object('target_post_id',({}), 'target_comment_id',CASE WHEN n.kind='comment' AND EXISTS(SELECT 1 FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id JOIN accounts author ON author.id=c.author_id WHERE c.id=n.object_id AND c.school_id=n.school_id AND NOT c.deleted AND c.visibility='visible' AND c.audit_status='approved' AND author.lifecycle_state='active' AND linjian_post_public(p)) THEN n.object_id ELSE NULL END) FROM notifications n WHERE ({}) AND ($5::text IS NULL OR n.kind=$5) ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4",
            include_str!("notification_target.sql"),
            include_str!("notification_visibility.sql")
        );
        Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(query))
            .bind(s)
            .bind(a.id)
            .bind(limit)
            .bind(offset)
            .bind(kind.map(|value| value.as_str()))
            .bind(a.has_permission(s, "content.post.read"))
            .fetch_all(&self.0)
            .await?)
    }
    pub async fn notification_summary(
        &self,
        actor: &Actor,
        school: Uuid,
    ) -> Result<crate::community::domain::notification_summary::NotificationSummary> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(school)
            .await?;
        let query = format!(
            "SELECT count(*) FROM notifications n WHERE ({}) AND n.read_at IS NULL",
            include_str!("notification_visibility.sql")
        );
        let unread_count = sqlx::query_scalar(sqlx::AssertSqlSafe(query))
            .bind(school)
            .bind(actor.id)
            .fetch_one(&self.0)
            .await?;
        Ok(
            crate::community::domain::notification_summary::NotificationSummary {
                id: school,
                school_id: school,
                unread_count,
            },
        )
    }
    pub async fn read(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        sqlx::query("UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE school_id=$1 AND account_id=$2 AND id=$3").bind(s).bind(a.id).bind(id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
}

impl crate::community::south::port::NotificationStore for Repository {
    async fn notifications(
        &self,
        a: &Actor,
        s: Uuid,
        page: Page,
        kind: Option<crate::community::domain::notification_query::NotificationKind>,
    ) -> Result<Vec<Value>> {
        Repository::notifications(self, a, s, page, kind).await
    }
    async fn notification_summary(
        &self,
        actor: &Actor,
        school: Uuid,
    ) -> Result<crate::community::domain::notification_summary::NotificationSummary> {
        Repository::notification_summary(self, actor, school).await
    }
    async fn read(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<()> {
        Repository::read(self, a, s, id).await
    }
}
