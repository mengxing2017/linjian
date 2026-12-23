use super::*;

impl RetentionStore for Repository {
    async fn cleanup(&self) -> Result<()> {
        let mut tx = self.0.begin().await?;
        sqlx::query("UPDATE dm_messages SET text=NULL WHERE id IN(SELECT m.id FROM dm_messages m JOIN dm_conversations c ON c.id=m.conversation_id JOIN accounts a ON a.id=c.low_account_id LEFT JOIN accounts b ON b.id=c.high_account_id WHERE m.text IS NOT NULL AND (m.created_at<now()-interval '180 days' OR a.lifecycle_state<>'active' OR (b.id IS NOT NULL AND b.lifecycle_state<>'active')) LIMIT 1000 FOR UPDATE OF m SKIP LOCKED)").execute(&mut *tx).await?;
        sqlx::query("DELETE FROM dm_reports WHERE id IN(SELECT id FROM dm_reports WHERE closed_at<now()-interval '90 days' LIMIT 1000)").execute(&mut *tx).await?;
        sqlx::query("DELETE FROM dm_conversations WHERE id IN(SELECT id FROM dm_conversations WHERE updated_at<now()-interval '180 days' LIMIT 100)").execute(&mut *tx).await?;
        sqlx::query("DELETE FROM audit_events WHERE id IN(SELECT id FROM audit_events WHERE action LIKE 'dm.%' AND created_at<now()-interval '365 days' LIMIT 1000)").execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
}
