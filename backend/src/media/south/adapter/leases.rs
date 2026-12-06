use super::{lifecycle, postgres::Repository};
use crate::business::{Actor, Error, Result, require};
use backon::{ConstantBuilder, Retryable};
use serde_json::{Value, json};
use std::time::Duration;
use uuid::Uuid;

#[derive(Debug)]
enum AttemptError {
    Locked(sqlx::Error),
    Business(Error),
}

impl From<Error> for AttemptError {
    fn from(error: Error) -> Self {
        Self::Business(error)
    }
}

impl Repository {
    pub async fn lease(
        &self,
        actor: &Actor,
        school: Uuid,
        draft: Uuid,
        ids: Vec<Uuid>,
    ) -> Result<Value> {
        actor.authorize(school, "member")?;
        require(ids.len() <= 9, "最多9张图片")?;
        let mut ids = ids;
        ids.sort();
        ids.dedup();
        tokio::time::timeout(
            Duration::from_secs(5),
            (|| self.lease_attempt(actor, school, draft, &ids))
                .retry(
                    ConstantBuilder::default()
                        .with_delay(Duration::from_millis(50))
                        .with_max_times(99),
                )
                .when(|error| matches!(error, AttemptError::Locked(_)))
                .notify(|_, delay| {
                    tracing::debug!(
                        operation = "media_draft_lease",
                        delay_ms = delay.as_millis() as u64,
                        "retrying rolled-back NOWAIT conflict"
                    )
                }),
        )
        .await
        .map_err(|_| Error::Unavailable)?
        .map_err(|error| match error {
            AttemptError::Locked(error) => error.into(),
            AttemptError::Business(error) => error,
        })
    }

    async fn lease_attempt(
        &self,
        actor: &Actor,
        school: Uuid,
        draft: Uuid,
        ids: &[Uuid],
    ) -> std::result::Result<Value, AttemptError> {
        let mut tx = lifecycle::begin(&self.0).await?;
        let result = async {
            crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, actor, school).await?;
            crate::schools::south::adapter::postgres::preview::authorize(&mut tx, actor, Some(school), "member").await?;
            for id in ids {
                sqlx::query("SELECT id FROM file_assets WHERE id=$1 AND school_id=$2 AND owner_id=$3 AND purpose='post_image' AND state='ready' FOR UPDATE NOWAIT")
                    .bind(id).bind(school).bind(actor.id).fetch_optional(&mut *tx).await
                    .map_err(|error| {
                        if error.as_database_error().is_some_and(|database| database.code().as_deref()==Some("55P03")) {
                            AttemptError::Locked(error)
                        } else {
                            AttemptError::Business(error.into())
                        }
                    })?.ok_or(Error::NotFound)?;
                let eligible: bool = sqlx::query_scalar("SELECT (NOT ever_bound AND expires_at>now()) OR EXISTS(SELECT 1 FROM file_asset_references r WHERE r.asset_id=file_assets.id) OR EXISTS(SELECT 1 FROM file_asset_leases l WHERE l.asset_id=file_assets.id AND l.owner_id=$2 AND l.expires_at>now()) FROM file_assets WHERE id=$1")
                    .bind(id).bind(actor.id).fetch_one(&mut *tx).await.map_err(Error::from)?;
                if !eligible {
                    return Err(AttemptError::Business(Error::NotFound));
                }
                sqlx::query("INSERT INTO file_asset_leases VALUES($1,$2,$3,now()+make_interval(days=>$4)) ON CONFLICT(asset_id,owner_id,draft_id) DO UPDATE SET expires_at=excluded.expires_at")
                    .bind(id).bind(actor.id).bind(draft).bind(self.1.config.lifecycle.draft_lease_days as i32).execute(&mut *tx).await.map_err(Error::from)?;
            }
            Ok(json!({"id":draft,"lease_days":self.1.config.lifecycle.draft_lease_days}))
        }.await;
        match result {
            Ok(value) => {
                tx.commit().await.map_err(Error::from)?;
                Ok(value)
            }
            Err(error) => {
                tx.rollback().await.map_err(Error::from)?;
                Err(error)
            }
        }
    }
}
