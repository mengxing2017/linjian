use super::*;

impl Repository {
    pub async fn status(
        &self,
        a: &Actor,
        school: Option<Uuid>,
        id: Uuid,
        v: StatusInput,
    ) -> Result<()> {
        authorize(a, school, true)?;
        v.validate()?;
        let reason = reason(&v.reason)?;
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::identity::south::adapter::postgres::lifecycle::lock_account_identity(&mut tx, id)
            .await?;
        if let Some(school) = school {
            crate::schools::south::adapter::postgres::permissions::authorize(
                &mut tx,
                a,
                school,
                "school.user.status.update",
            )
            .await?;
        }
        let (bound, _, revision) = lock_user(&mut tx, id).await?;
        if school.is_some() && bound != school {
            return Err(Error::NotFound);
        }
        if v.revision != revision {
            return Err(Error::Conflict);
        }
        let (status, previous_id, previous_expiry, checked_at): (String, Option<Uuid>, Option<DateTime<Utc>>, DateTime<Utc>) =
            sqlx::query_as("SELECT linjian_miniapp_status(status,ban_expires_at,statement_timestamp()),ban_id,ban_expires_at,statement_timestamp() FROM miniapp_users WHERE account_id=$1")
                .bind(id).fetch_one(&mut *tx).await?;
        use crate::identity::south::adapter::postgres::lifecycle;
        let (ban_id, expiry, operation) = match v.operation {
            Some(BanOperation::Ban) if status == "normal" => {
                let ban_id = Uuid::now_v7();
                let expiry =
                    checked_at + TimeDelta::seconds(v.duration_seconds.ok_or(Error::Conflict)?);
                lifecycle::ensure_timed_block(&mut tx, id, Some(a.id), &reason, ban_id, expiry)
                    .await?;
                lifecycle::revoke_credentials(&mut tx, id).await?;
                (Some(ban_id), Some(expiry), "ban")
            }
            Some(BanOperation::Adjust) if status == "banned" && v.ban_id == previous_id => {
                let expiry = v.ban_expires_at.ok_or(Error::Conflict)?;
                require(
                    expiry > checked_at && expiry <= checked_at + TimeDelta::days(MAX_BAN_DAYS),
                    "封禁到期时间超出允许范围",
                )?;
                lifecycle::update_timed_block(
                    &mut tx,
                    previous_id.ok_or(Error::Conflict)?,
                    a.id,
                    &reason,
                    Some(expiry),
                )
                .await?;
                (previous_id, Some(expiry), "adjust")
            }
            Some(BanOperation::Unban) | None
                if v.status == "normal" && status == "banned" && v.ban_id == previous_id =>
            {
                if let Some(ban_id) = previous_id {
                    lifecycle::update_timed_block(&mut tx, ban_id, a.id, &reason, None).await?;
                }
                (None, None, "unban")
            }
            None if v.status == "normal" && status == "normal" && previous_id.is_none() => {
                tx.commit().await?;
                return Ok(());
            }
            None if v.status == "banned" && previous_id.is_none() => {
                lifecycle::ensure_block(&mut tx, id, Some(a.id), &reason, "account_ban").await?;
                lifecycle::revoke_credentials(&mut tx, id).await?;
                if status == "banned" {
                    tx.commit().await?;
                    return Ok(());
                }
                (None, None, "ban")
            }
            _ => return Err(Error::Conflict),
        };
        sqlx::query("UPDATE miniapp_users SET status=$2,revision=revision+1,updated_at=$7,status_reason=$3,status_changed_at=$7,status_changed_by=$4,ban_id=$5,ban_expires_at=$6 WHERE account_id=$1")
            .bind(id).bind(&v.status).bind(&reason).bind(a.id).bind(ban_id).bind(expiry).bind(checked_at).execute(&mut *tx).await?;
        crate::identity::south::adapter::postgres::Repository::revoke_account_in(
            &mut tx,
            id,
            "user_status_changed",
        )
        .await?;
        sqlx::query("DELETE FROM sessions WHERE account_id=$1 AND kind='miniapp'")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        audit(
            &mut tx,
            a,
            bound,
            id,
            "miniapp_user.status",
            json!({"from":status,"to":v.status,"reason":reason,"operation":operation,
                "ban_id":ban_id.or(previous_id),"previous_ban_expires_at":previous_expiry,"ban_expires_at":expiry}),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
