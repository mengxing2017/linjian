use super::*;

pub(super) async fn school_kinds(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    school: Uuid,
) -> Result<Vec<&'static str>> {
    let mut kinds = Vec::new();
    for (kind, permission) in REVIEW_PERMISSIONS {
        match authorize(tx, actor, school, permission).await {
            Ok(()) => kinds.push(kind),
            Err(Error::Forbidden) => (),
            Err(error) => return Err(error),
        }
    }
    if kinds.is_empty() {
        return Err(Error::Forbidden);
    }
    Ok(kinds)
}

pub(super) async fn school_document(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    id: Uuid,
    kinds: &[&str],
) -> Result<Value> {
    sqlx::query_scalar("SELECT CASE WHEN status='pending' THEN document ELSE document || '{\"business\":null}'::jsonb END FROM verification_application_documents WHERE id=$1 AND school_id=$2 AND kind=ANY($3)")
        .bind(id).bind(school).bind(kinds).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)
}

pub(super) async fn review_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    id: Uuid,
    action: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO verification_audit(application_id,actor_id,action) VALUES($1,$2,$3)")
        .bind(id)
        .bind(actor.id)
        .bind(action)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

impl Repository {
    pub(super) async fn query_list(
        &self,
        owner: Option<(Uuid, Uuid)>,
        school: Option<Uuid>,
        page: &Page,
    ) -> Result<Vec<Value>> {
        let (limit, offset) = page.fetch_bounds()?;
        let status = page
            .status
            .as_deref()
            .or(if owner.is_none() {
                Some("pending")
            } else {
                None
            })
            .filter(|value| !value.is_empty());
        let (account, owner_school) = owner
            .map(|(account, school)| (Some(account), Some(school)))
            .unwrap_or_default();
        sqlx::query_scalar("SELECT document FROM verification_application_documents WHERE ($1::uuid IS NULL OR account_id=$1) AND ($2::uuid IS NULL OR school_id=$2) AND ($3::text IS NULL OR status=$3) AND ($4::text IS NULL OR kind=$4) ORDER BY submitted_at DESC,id DESC LIMIT $5 OFFSET $6")
            .bind(account).bind(owner_school.or(school)).bind(status).bind(&page.kind).bind(limit).bind(offset).fetch_all(&self.pool).await.map_err(Into::into)
    }

    pub(super) async fn query_detail(
        &self,
        id: Uuid,
        owner: Option<(Uuid, Uuid)>,
    ) -> Result<Value> {
        let (account, school) = owner
            .map(|(account, school)| (Some(account), Some(school)))
            .unwrap_or_default();
        sqlx::query_scalar("SELECT document FROM verification_application_documents WHERE id=$1 AND ($2::uuid IS NULL OR (account_id=$2 AND school_id=$3))")
            .bind(id).bind(account).bind(school).fetch_optional(&self.pool).await?.ok_or(Error::NotFound)
    }

    pub(super) async fn query_school_list(
        &self,
        actor: &Actor,
        school: Uuid,
        page: &Page,
    ) -> Result<Vec<Value>> {
        let mut tx = self.pool.begin().await?;
        let mut kinds = school_kinds(&mut tx, actor, school).await?;
        if let Some(kind) = page.kind.as_deref().filter(|kind| !kind.is_empty()) {
            require(
                REVIEW_PERMISSIONS.iter().any(|(known, _)| *known == kind),
                "认证类型无效",
            )?;
            kinds.retain(|allowed| *allowed == kind);
            if kinds.is_empty() {
                return Err(Error::Forbidden);
            }
        }
        let (limit, offset) = page.fetch_bounds()?;
        let status = page
            .status
            .as_deref()
            .or(Some("pending"))
            .filter(|status| !status.is_empty());
        let items = sqlx::query_scalar("SELECT document || '{\"business\":null,\"materials\":[]}'::jsonb FROM verification_application_documents WHERE school_id=$1 AND kind=ANY($2) AND ($3::text IS NULL OR status=$3) ORDER BY submitted_at DESC,id DESC LIMIT $4 OFFSET $5")
            .bind(school).bind(kinds).bind(status).bind(limit).bind(offset).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok(items)
    }

    pub(super) async fn query_school_detail(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> Result<Value> {
        let mut tx = self.pool.begin().await?;
        let kinds = school_kinds(&mut tx, actor, school).await?;
        let document = school_document(&mut tx, school, id, &kinds).await?;
        tx.commit().await?;
        Ok(document)
    }

    pub(super) async fn query_school_student_number(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> Result<Value> {
        let mut tx = self.pool.begin().await?;
        if !school_kinds(&mut tx, actor, school)
            .await?
            .contains(&"student")
        {
            return Err(Error::NotFound);
        }
        let encrypted: Vec<u8> = sqlx::query_scalar("SELECT number_cipher FROM verification_applications WHERE id=$1 AND school_id=$2 AND kind='student' AND status='pending' AND deadline>statement_timestamp() AND number_cipher IS NOT NULL")
            .bind(id).bind(school).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        let number = secrets::decrypt(id, encrypted)?;
        review_audit(&mut tx, actor, id, "school_student_number_viewed").await?;
        tx.commit().await?;
        Ok(json!({"id":id,"student_number":number}))
    }

    pub(super) async fn query_student_number(&self, actor: &Actor, id: Uuid) -> Result<Value> {
        actor.platform()?;
        let mut tx = self.pool.begin().await?;
        let encrypted: Vec<u8> = sqlx::query_scalar("SELECT coalesce(n.ciphertext,CASE WHEN v.status='pending' AND v.deadline>statement_timestamp() THEN v.number_cipher END) FROM verification_applications v LEFT JOIN verification_student_numbers n ON n.application_id=v.id WHERE v.id=$1")
            .bind(id).fetch_optional(&mut *tx).await?.flatten().ok_or(Error::NotFound)?;
        let number = secrets::decrypt(id, encrypted)?;
        sqlx::query("INSERT INTO verification_audit(application_id,actor_id,action) VALUES($1,$2,'student_number_viewed')").bind(id).bind(actor.id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(json!({"id":id,"student_number":number}))
    }
}
