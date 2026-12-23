use super::*;

impl crate::content_publication::south::port::RetryStore for Repository {
    async fn retry(&self, actor: &Actor, school: Uuid, id: Uuid, input: Retry) -> Result<()> {
        Repository::retry(self, actor, school, id, input).await
    }
}

impl Repository {
    pub async fn retry(&self, a: &Actor, school: Uuid, id: Uuid, input: Retry) -> Result<()> {
        a.platform()?;
        let reason = text(&input.reason, 1, 500)?;
        let mut tx = self.0.begin().await?;
        crate::schools::south::adapter::postgres::preview::platform(&mut tx, a).await?;
        sqlx::query("SELECT id FROM schools WHERE id=$1 FOR UPDATE")
            .bind(school)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(Error::NotFound)?;
        let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM forum_outbox WHERE id=$1 AND school_id=$2 AND request_body IS NULL AND forum_publication_is_current(id))").bind(id).bind(school).fetch_one(&mut *tx).await?;
        if !exists {
            return Err(Error::Conflict);
        }
        let n=sqlx::query("UPDATE forum_publication_preparations SET state='pending',last_error_code=NULL,next_attempt_at=now(),revision=revision+1 WHERE event_id=$1 AND revision=$2 AND state IN ('blocked','retry_wait') AND (lease_until IS NULL OR lease_until<=now())").bind(id).bind(input.revision).execute(&mut *tx).await?.rows_affected();
        if n == 0 {
            return Err(Error::Conflict);
        }
        crate::audit::south::adapter::postgres::record(
            &mut tx,
            a,
            school,
            "source_preparation.retry",
            id,
            json!({"reason":reason}),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
