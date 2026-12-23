use super::*;

impl MaintenanceStore for Repository {
    async fn cleanup(&self) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        Self::expire(&mut tx, None).await?;
        sqlx::query("UPDATE verification_applications SET number_cipher=NULL,number_digest=NULL,submission_digest=NULL WHERE status IN ('rejected','withdrawn') AND number_cipher IS NOT NULL AND closed_at+interval '72 hours'<=statement_timestamp()")
            .execute(&mut *tx).await?;
        Self::release_expired_unavailable_numbers(&mut tx, None).await?;
        tx.commit().await?;
        let mut tx = self.pool.begin().await?;
        let items: Vec<(Uuid,Uuid)> = sqlx::query_as("SELECT m.id,m.store_id FROM verification_materials m LEFT JOIN verification_applications v ON v.id=m.application_id WHERE (m.application_id IS NULL OR v.status<>'pending') AND m.delete_at<=statement_timestamp() ORDER BY m.delete_at LIMIT 100 FOR UPDATE OF m SKIP LOCKED")
            .fetch_all(&mut *tx).await?;
        let mut failure = None;
        if !items.is_empty() {
            let files = self.files().await?;
            for (id, store) in items {
                if let Err(error) = files.delete(store, id).await {
                    failure = Some(error);
                    continue;
                }
                sqlx::query("DELETE FROM verification_materials WHERE id=$1")
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        tx.commit().await?;
        failure.map_or(Ok(()), Err)
    }
}

impl Repository {
    pub(super) async fn expire(
        tx: &mut Transaction<'_, Postgres>,
        account: Option<Uuid>,
    ) -> Result<()> {
        sqlx::query("WITH expired AS (UPDATE verification_applications SET status='rejected',closed_at=deadline,reason='审核超时',revision=revision+1,number_digest=NULL,submission_digest=NULL WHERE status='pending' AND deadline<=statement_timestamp() AND ($1::uuid IS NULL OR account_id=$1) RETURNING id,closed_at) UPDATE verification_materials m SET delete_at=expired.closed_at+interval '72 hours' FROM expired WHERE m.application_id=expired.id")
            .bind(account).execute(&mut **tx).await?;
        Ok(())
    }
}
