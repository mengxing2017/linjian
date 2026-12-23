use super::*;

impl Repository {
    pub(super) async fn files(&self) -> Result<&Files> {
        self.files
            .get_or_try_init(|| async {
                let policy = self.policy.clone();
                let public = self.public.clone();
                tokio::task::spawn_blocking(move || {
                    private_files::open_in_namespace(&policy, &public, ".verification-materials")
                })
                .await
                .map_err(|_| Error::Unavailable)?
            })
            .await
    }

    pub(super) async fn material_upload(
        &self,
        actor: &Actor,
        school: Uuid,
        purpose: &str,
        bytes: Vec<u8>,
    ) -> Result<Value> {
        require(
            matches!(purpose, "student" | "license" | "portrait" | "emblem"),
            "材料用途无效",
        )?;
        let permit = self
            .decode
            .clone()
            .try_acquire_owned()
            .map_err(|_| Error::RateLimited)?;
        let bytes = private_files::normalize(bytes, &self.policy, permit).await?;
        let files = self.files().await?;
        let id = Uuid::new_v4();
        let mut tx = self.pool.begin().await?;
        Self::guard(&mut tx, actor, school).await?;
        let unbound: i64 = sqlx::query_scalar("SELECT count(*) FROM verification_materials WHERE account_id=$1 AND application_id IS NULL AND delete_at>now()")
            .bind(actor.id).fetch_one(&mut *tx).await?;
        if unbound >= 15 {
            return Err(Error::ResourceLimited);
        }
        let expires: DateTime<Utc> = sqlx::query_scalar("INSERT INTO verification_materials(id,school_id,account_id,purpose,store_id,size_bytes,hash,delete_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '72 hours') RETURNING delete_at")
            .bind(id).bind(school).bind(actor.id).bind(purpose).bind(files.store_id).bind(bytes.len() as i64).bind(digest(&bytes)).fetch_one(&mut *tx).await?;
        tx.commit().await?;
        files.write(id, bytes).await?;
        sqlx::query("UPDATE verification_materials SET ready=true WHERE id=$1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(json!({"id":id,"purpose":purpose,"expires_at":expires}))
    }

    pub(super) async fn material_school_preview(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        material: Uuid,
    ) -> Result<Vec<u8>> {
        let mut tx = self.pool.begin().await?;
        let kinds = school_kinds(&mut tx, actor, school).await?;
        let (store, size, hash): (Uuid, i64, String) = sqlx::query_as("SELECT m.store_id,m.size_bytes,m.hash FROM verification_applications v JOIN verification_materials m ON m.application_id=v.id AND m.school_id=v.school_id WHERE v.id=$1 AND v.school_id=$2 AND v.kind=ANY($3) AND m.id=$4 AND m.ready AND v.status='pending' AND v.deadline>statement_timestamp()")
            .bind(id).bind(school).bind(kinds).bind(material).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        let bytes = self
            .files()
            .await?
            .read(store, material, size, hash)
            .await?;
        review_audit(&mut tx, actor, id, "school_material_viewed").await?;
        tx.commit().await?;
        Ok(bytes)
    }

    pub(super) async fn material_preview(
        &self,
        id: Uuid,
        owner: Option<(Uuid, Uuid)>,
    ) -> Result<Vec<u8>> {
        let (account, school) = owner
            .map(|(account, school)| (Some(account), Some(school)))
            .unwrap_or_default();
        let (store,size,hash): (Uuid,i64,String) = sqlx::query_as("SELECT m.store_id,m.size_bytes,m.hash FROM verification_materials m LEFT JOIN verification_applications v ON v.id=m.application_id WHERE m.id=$1 AND m.ready AND ($2::uuid IS NULL OR (m.account_id=$2 AND m.school_id=$3)) AND ((m.application_id IS NULL AND $2 IS NOT NULL AND m.delete_at>statement_timestamp()) OR (v.status='pending' AND v.deadline>statement_timestamp()))")
            .bind(id).bind(account).bind(school).fetch_optional(&self.pool).await?.ok_or(Error::NotFound)?;
        self.files().await?.read(store, id, size, hash).await
    }
}
