use super::Repository;
use crate::business::Result;

impl Repository {
    pub async fn cleanup_metrics(&self) -> Result<()> {
        let mut tx = self.0.begin().await?;
        sqlx::query("DELETE FROM operation_metric_events WHERE ctid IN (SELECT ctid FROM operation_metric_events WHERE created_at<now()-interval '8 days' LIMIT 1000 FOR UPDATE SKIP LOCKED)")
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM operation_daily_metrics WHERE ctid IN (SELECT ctid FROM operation_daily_metrics WHERE day<(now() AT TIME ZONE 'Asia/Shanghai')::date-365 LIMIT 1000 FOR UPDATE SKIP LOCKED)").execute(&mut *tx).await?;
        sqlx::query("DELETE FROM operation_report_snapshots WHERE id IN (SELECT id FROM operation_report_snapshots WHERE expires_at<now() ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
