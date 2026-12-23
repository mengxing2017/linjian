use super::*;

impl QualificationStore for Repository {
    async fn qualifications(&self, actor: &Actor, school: Uuid) -> Result<Vec<Value>> {
        sqlx::query_scalar("SELECT jsonb_build_object('id',id,'kind',kind,'expires_at',expires_at) FROM verification_qualifications WHERE school_id=$1 AND account_id=$2 AND expires_at>statement_timestamp() ORDER BY kind")
            .bind(school).bind(actor.id).fetch_all(&self.pool).await.map_err(Into::into)
    }
    async fn remove(
        &self,
        actor: &Actor,
        id: Uuid,
        school: Option<Uuid>,
        reason: Option<&str>,
    ) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        let account: Uuid =
            sqlx::query_scalar("SELECT account_id FROM verification_qualifications WHERE id=$1")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(Error::NotFound)?;
        if let Some(school) = school {
            if actor.id != account {
                return Err(Error::NotFound);
            }
            Self::guard(&mut tx, actor, school).await?;
        } else {
            actor.platform()?;
            sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
                .bind(account)
                .execute(&mut *tx)
                .await?;
        }
        let (kind, affected_school): (String, Uuid) = sqlx::query_as("DELETE FROM verification_qualifications WHERE id=$1 AND ($2::uuid IS NULL OR (school_id=$2 AND kind='merchant')) RETURNING kind,school_id")
            .bind(id).bind(school).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        if kind == "student" {
            sqlx::query(
                "DELETE FROM verification_student_numbers WHERE account_id=$1 AND school_id=$2",
            )
            .bind(account)
            .bind(affected_school)
            .execute(&mut *tx)
            .await?;
        }
        if school.is_some() {
            sqlx::query("UPDATE verification_applications SET business=NULL WHERE account_id=$1 AND school_id=$2 AND kind='merchant' AND status='approved'").bind(account).bind(affected_school).execute(&mut *tx).await?;
            sqlx::query("WITH withdrawn AS (UPDATE verification_applications SET status='withdrawn',closed_at=statement_timestamp(),revision=revision+1,submission_digest=NULL WHERE account_id=$1 AND school_id=$2 AND kind='merchant' AND status='pending' RETURNING id,closed_at) UPDATE verification_materials m SET delete_at=withdrawn.closed_at+interval '72 hours' FROM withdrawn WHERE m.application_id=withdrawn.id")
                .bind(account).bind(affected_school).execute(&mut *tx).await?;
        }
        sqlx::query("INSERT INTO verification_audit(application_id,actor_id,action,reason) VALUES($1,$2,$3,$4)")
            .bind(id).bind(actor.id).bind(if school.is_some(){"cancelled"}else{"revoked"}).bind(reason).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
}

impl Repository {
    pub(super) async fn check_number(
        tx: &mut Transaction<'_, Postgres>,
        account: Uuid,
        school: Uuid,
        hash: &[u8],
    ) -> Result<()> {
        Self::release_expired_unavailable_numbers(tx, Some((school, hash))).await?;
        let existing: Option<Uuid> = sqlx::query_scalar(
            "SELECT account_id FROM verification_student_numbers WHERE school_id=$1 AND digest=$2",
        )
        .bind(school)
        .bind(hash)
        .fetch_optional(&mut **tx)
        .await?;
        require(
            existing.is_none_or(|owner| owner == account),
            "该学号已有认证记录",
        )?;
        let different: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM verification_student_numbers WHERE school_id=$1 AND account_id=$2 AND digest<>$3)")
            .bind(school).bind(account).bind(hash).fetch_one(&mut **tx).await?;
        require(!different, "请使用原认证学号")
    }

    pub(super) async fn release_expired_unavailable_numbers(
        tx: &mut Transaction<'_, Postgres>,
        number: Option<(Uuid, &[u8])>,
    ) -> Result<()> {
        let (school, digest) = number
            .map(|(school, digest)| (Some(school), Some(digest)))
            .unwrap_or_default();
        sqlx::query("DELETE FROM verification_student_numbers n USING verification_qualifications q,accounts a
            WHERE n.application_id=q.id AND n.account_id=a.id AND q.expires_at<=statement_timestamp()
            AND ($1::uuid IS NULL OR (n.school_id=$1 AND n.digest=$2))
            AND (NOT a.active OR a.lifecycle_state<>'active' OR NOT EXISTS(
                SELECT 1 FROM miniapp_users u WHERE u.account_id=a.id
                AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal'))")
            .bind(school).bind(digest).execute(&mut **tx).await?;
        Ok(())
    }
}
