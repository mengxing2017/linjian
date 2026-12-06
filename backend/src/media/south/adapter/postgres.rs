use super::filesystem::{Files, digest};
use crate::business::{Actor, Error, Result, require};
use crate::media::domain::static_image;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

fn retry_state(
    row: &sqlx::postgres::PgRow,
    purpose: &str,
    input_hash: &str,
    store: Uuid,
) -> Result<(Uuid, bool)> {
    let fingerprint: String = row.get("upload_sha256");
    if fingerprint != input_hash {
        return Err(Error::Conflict);
    }
    if row.get::<Uuid, _>("store_id") != store {
        return Err(Error::Unavailable);
    }
    let ready = match row.get::<String, _>("state").as_str() {
        "ready" => true,
        "uploading" => false,
        _ => return Err(Error::Conflict),
    };
    static_image::validate_processing(
        purpose,
        row.get::<Option<String>, _>("processing_version")
            .as_deref(),
    )?;
    Ok((row.get("id"), ready))
}
#[derive(Clone)]
pub struct Repository(pub PgPool, pub Files);
impl Repository {
    pub async fn feed_thumbnail(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> Result<(String, Vec<u8>)> {
        self.authorize_image(actor, school, id).await?;
        let row = sqlx::query("SELECT f.store_id,f.size_bytes,f.sha256 FROM file_assets f JOIN accounts a ON a.id=f.owner_id WHERE f.id=$1 AND f.state='ready' AND a.lifecycle_state='active'")
            .bind(id).fetch_optional(&self.0).await?.ok_or(Error::NotFound)?;
        let bytes = self
            .1
            .feed_thumbnail_asset(
                row.get("store_id"),
                id,
                row.get("size_bytes"),
                row.get("sha256"),
            )
            .await?;
        self.authorize_image(actor, school, id).await?;
        Ok(("image/jpeg".into(), bytes))
    }
    pub async fn upload(
        &self,
        a: &Actor,
        school: Option<Uuid>,
        purpose: &str,
        bytes: Vec<u8>,
        key: Uuid,
    ) -> Result<Value> {
        self.upload_scoped(a, school, purpose, bytes, key, "operation.banner.create")
            .await
    }
    pub async fn upload_scoped(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        purpose: &str,
        bytes: Vec<u8>,
        key: Uuid,
        permission: &str,
    ) -> Result<Value> {
        require(
            !bytes.is_empty()
                && bytes.len() <= self.1.config.upload.max_image_bytes
                && bytes.len() <= static_image::MAX_UPLOAD_BYTES,
            "图片不能超过 5 MiB",
        )?;
        crate::schools::domain::permissions::artwork_context(permission, true)?;
        let mut tx = super::lifecycle::begin(&self.0).await?;
        if !actor.is_admin_browser()
            && let Some(s) = school
        {
            crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, actor, s).await?;
            if purpose == "post_image" {
                crate::miniapp_users::south::adapter::postgres::phone::require_verified(
                    &mut tx, actor,
                )
                .await?;
            }
        }
        match purpose {
            "avatar" => {
                require(
                    !actor.is_admin_browser() && school.is_none(),
                    "请使用小程序身份",
                )?;
                let (_, status, _) =
                    crate::miniapp_users::south::adapter::postgres::lock_user(&mut tx, actor.id)
                        .await?;
                if status != "normal" {
                    return Err(Error::MiniappBanned);
                }
                crate::miniapp_users::south::adapter::postgres::guard_session(&mut tx, actor)
                    .await?;
            }
            "operation_artwork" => {
                crate::schools::south::adapter::postgres::preview::authorize(
                    &mut tx, actor, school, permission,
                )
                .await?;
            }
            "post_image" | "feedback_evidence" => {
                let s = school.ok_or(Error::Forbidden)?;
                actor.authorize(s, "member")?;
                crate::schools::south::adapter::postgres::preview::authorize(
                    &mut tx, actor, school, "member",
                )
                .await?;
            }
            _ => return Err(Error::Invalid("图片用途无效".into())),
        }
        tx.commit().await?;
        let input_hash = digest(&bytes);
        let existing = sqlx::query("SELECT id,sha256,upload_sha256,processing_version,state,store_id FROM file_assets WHERE owner_id=$1 AND school_id IS NOT DISTINCT FROM $2 AND purpose=$3 AND idempotency_key=$4 AND artwork_permission IS NOT DISTINCT FROM $5")
            .bind(actor.id).bind(school).bind(purpose).bind(key).bind(if purpose == "operation_artwork" {Some(permission)} else {None})
            .fetch_optional(&self.0).await?;
        if let Some(row) = existing.as_ref() {
            let (id, ready) = retry_state(row, purpose, &input_hash, self.1.store_id)?;
            if ready {
                return self.view(id).await;
            }
        }
        let (input, (mime, w, h, bytes)) = if static_image::processing_version(purpose).is_some() {
            let input = std::sync::Arc::new(bytes);
            let prepared = self
                .1
                .prepare_image_matching(
                    input.clone(),
                    purpose,
                    existing.as_ref().map(|row| row.get("sha256")),
                )
                .await?;
            (Some(input), prepared)
        } else {
            (None, self.1.validate(bytes).await?)
        };
        let hash = digest(&bytes);
        let id = Uuid::now_v7();
        let hours = if purpose == "operation_artwork" {
            self.1.config.lifecycle.artwork_unbound_ttl_hours
        } else {
            self.1.config.lifecycle.unbound_ttl_hours
        };
        let row=sqlx::query("INSERT INTO file_assets(id,school_id,owner_id,purpose,store_id,mime_type,size_bytes,width,height,sha256,state,idempotency_key,expires_at,gc_after,artwork_permission,upload_sha256,processing_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'uploading',$11,now()+make_interval(hours=>$12),now()+make_interval(hours=>$12),$13,$14,$15) ON CONFLICT DO NOTHING RETURNING id")
            .bind(id).bind(school).bind(actor.id).bind(purpose).bind(self.1.store_id).bind(&mime).bind(bytes.len() as i64).bind(w as i32).bind(h as i32).bind(&hash).bind(key).bind(hours as i32).bind(if purpose == "operation_artwork" {Some(permission)} else {None}).bind(&input_hash).bind(static_image::processing_version(purpose)).fetch_optional(&self.0).await?;
        if row.is_none() {
            let row=sqlx::query("SELECT id,sha256,upload_sha256,processing_version,state,store_id FROM file_assets WHERE owner_id=$1 AND school_id IS NOT DISTINCT FROM $2 AND purpose=$3 AND idempotency_key=$4 AND artwork_permission IS NOT DISTINCT FROM $5").bind(actor.id).bind(school).bind(purpose).bind(key).bind(if purpose == "operation_artwork" {Some(permission)} else {None}).fetch_one(&self.0).await?;
            let (existing, ready) = retry_state(&row, purpose, &input_hash, self.1.store_id)?;
            if ready {
                return self.view(existing).await;
            }
            let bytes = if row.get::<String, _>("sha256") != hash {
                let input = input.ok_or(Error::Conflict)?;
                self.1
                    .prepare_image_matching(input, purpose, Some(row.get("sha256")))
                    .await?
                    .3
            } else {
                bytes
            };
            return self
                .finish(actor, school, purpose, existing, permission, bytes)
                .await;
        }
        self.finish(actor, school, purpose, id, permission, bytes)
            .await
    }
    async fn finish(
        &self,
        a: &Actor,
        school: Option<Uuid>,
        purpose: &str,
        id: Uuid,
        permission: &str,
        bytes: Vec<u8>,
    ) -> Result<Value> {
        let mut tx = super::lifecycle::begin(&self.0).await?;
        // Recheck authorization after I/O: a revoked session cannot finalize.
        if !a.is_admin_browser()
            && let Some(s) = school
        {
            crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
            if purpose == "post_image" {
                crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, a)
                    .await?;
            }
        }
        if purpose == "avatar" {
            crate::miniapp_users::south::adapter::postgres::guard_session(&mut tx, a).await?;
        } else {
            crate::schools::south::adapter::postgres::preview::authorize(
                &mut tx,
                a,
                school,
                if purpose == "operation_artwork" {
                    permission
                } else {
                    "member"
                },
            )
            .await?;
        }
        let asset =
            sqlx::query("SELECT state,sha256,size_bytes,processing_version FROM file_assets WHERE id=$1 FOR UPDATE")
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
        let state: String = asset.get("state");
        if state == "ready" {
            tx.commit().await?;
            return self.view(id).await;
        }
        if state != "uploading" {
            return Err(Error::Conflict);
        }
        if static_image::processing_version(purpose).is_some() {
            static_image::validate_output(&bytes)?;
            static_image::validate_processing(
                purpose,
                asset
                    .get::<Option<String>, _>("processing_version")
                    .as_deref(),
            )?;
        }
        if asset.get::<String, _>("sha256") != digest(&bytes)
            || asset.get::<i64, _>("size_bytes") != bytes.len() as i64
        {
            return Err(Error::Conflict);
        }
        self.1.resume_write(id, bytes).await?;
        if !a.is_admin_browser()
            && let Some(school) = school
        {
            crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, school).await?;
        }
        sqlx::query("UPDATE file_assets SET state='ready' WHERE id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        match purpose {
            "operation_artwork" => {
                sqlx::query("INSERT INTO operational_media(id,school_id,owner_id,mime_type,size_bytes,width,height) SELECT id,school_id,owner_id,mime_type,size_bytes,width,height FROM file_assets WHERE id=$1").bind(id).execute(&mut *tx).await?;
            }
            "avatar" => {
                sqlx::query("INSERT INTO miniapp_avatar_assets(id,owner_id,mime_type) SELECT id,owner_id,mime_type FROM file_assets WHERE id=$1").bind(id).execute(&mut *tx).await?;
            }
            _ => {
                sqlx::query("INSERT INTO media_assets(id,school_id,owner_id,mime_type,size_bytes) SELECT id,school_id,owner_id,mime_type,size_bytes FROM file_assets WHERE id=$1").bind(id).execute(&mut *tx).await?;
            }
        }
        tx.commit().await?;
        self.view(id).await
    }
    pub async fn view(&self, id: Uuid) -> Result<Value> {
        let mut v:Value=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'purpose',purpose,'mime_type',mime_type,'size_bytes',size_bytes,'width',width,'height',height,'expires_at',expires_at) FROM file_assets WHERE id=$1 AND state='ready'").bind(id).fetch_optional(&self.0).await?.ok_or(Error::NotFound)?;
        let (s, p): (Option<Uuid>, String) =
            sqlx::query_as("SELECT school_id,purpose FROM file_assets WHERE id=$1")
                .bind(id)
                .fetch_one(&self.0)
                .await?;
        v["url"] = json!(match p.as_str() {
            "avatar" => format!("/api/v1/miniapp/avatar-assets/{id}"),
            "operation_artwork" => format!(
                "{}/resource-artwork/{id}",
                s.map(|s| format!("/api/v1/schools/{s}"))
                    .unwrap_or("/api/v1/platform".into())
            ),
            _ => format!("/api/v1/schools/{}/media/{id}", s.ok_or(Error::Forbidden)?),
        });
        v["image_ref"] = json!({"kind":"asset","id":id});
        Ok(v)
    }
    /// Only call after the business object's authorization has been checked.
    pub async fn read(&self, id: Uuid) -> Result<(String, Vec<u8>)> {
        let private:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM file_assets f JOIN accounts a ON a.id=f.owner_id WHERE f.id=$1 AND a.lifecycle_state<>'active')").bind(id).fetch_one(&self.0).await?;
        if private {
            return Err(Error::NotFound);
        }
        let r=sqlx::query("SELECT mime_type,store_id,size_bytes,sha256 FROM file_assets WHERE id=$1 AND state='ready'").bind(id).fetch_optional(&self.0).await?.ok_or(Error::NotFound)?;
        Ok((
            r.get("mime_type"),
            self.1
                .read(r.get("store_id"), id, r.get("size_bytes"), r.get("sha256"))
                .await?,
        ))
    }
    pub async fn get(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<(String, Vec<u8>)> {
        self.authorize_image(a, s, id).await?;
        self.read(id).await
    }
    async fn authorize_image(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<()> {
        a.authorize(s, "member")?;
        let allowed:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM file_assets f WHERE f.id=$1 AND f.school_id=$2 AND f.state='ready' AND ((f.owner_id=$3 AND ((NOT f.ever_bound AND f.expires_at>now() AND NOT EXISTS(SELECT 1 FROM file_asset_references r WHERE r.asset_id=f.id)) OR EXISTS(SELECT 1 FROM file_asset_leases l WHERE l.asset_id=f.id AND l.owner_id=$3 AND l.expires_at>now()))) OR (f.purpose='post_image' AND EXISTS(SELECT 1 FROM posts p WHERE p.school_id=$2 AND EXISTS(SELECT 1 FROM post_images i WHERE i.post_id=p.id AND i.asset_id=f.id) AND p.visibility<>'deleted' AND ($5 OR NOT linjian_post_disliked(p.school_id,p.id,$3)) AND (p.author_id=$3 OR $5 OR (linjian_post_public(p))))) OR (f.purpose='feedback_evidence' AND EXISTS(SELECT 1 FROM cases c WHERE c.school_id=$2 AND c.kind='feedback' AND c.deleted_at IS NULL AND c.images @> $4 AND (c.account_id=$3 OR $6)))))")
            .bind(id).bind(s).bind(a.id).bind(json!([format!("/api/v1/schools/{s}/media/{id}")])).bind(a.has_permission(s,"content.post.read")).bind(a.has_permission(s,"content.case.read")).fetch_one(&self.0).await?;
        if !allowed {
            return Err(Error::NotFound);
        }
        Ok(())
    }
    pub async fn lease(&self, a: &Actor, s: Uuid, draft: Uuid, ids: Vec<Uuid>) -> Result<Value> {
        a.authorize(s, "member")?;
        require(ids.len() <= 9, "最多9张图片")?;
        let mut ids = ids;
        ids.sort();
        ids.dedup();
        let mut tx = super::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        crate::schools::south::adapter::postgres::preview::authorize(&mut tx, a, Some(s), "member")
            .await?;
        for id in ids {
            sqlx::query("SELECT id FROM file_assets WHERE id=$1 AND school_id=$2 AND owner_id=$3 AND purpose='post_image' AND state='ready' FOR UPDATE")
                .bind(id).bind(s).bind(a.id).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
            // A lock wait may have crossed the last reference's deletion. Check eligibility
            // in a new command so an old statement snapshot cannot resurrect the asset.
            let eligible: bool = sqlx::query_scalar("SELECT (NOT ever_bound AND expires_at>now()) OR EXISTS(SELECT 1 FROM file_asset_references r WHERE r.asset_id=file_assets.id) OR EXISTS(SELECT 1 FROM file_asset_leases l WHERE l.asset_id=file_assets.id AND l.owner_id=$2 AND l.expires_at>now()) FROM file_assets WHERE id=$1")
                .bind(id).bind(a.id).fetch_one(&mut *tx).await?;
            if !eligible {
                return Err(Error::NotFound);
            }
            sqlx::query("INSERT INTO file_asset_leases VALUES($1,$2,$3,now()+make_interval(days=>$4)) ON CONFLICT(asset_id,owner_id,draft_id) DO UPDATE SET expires_at=excluded.expires_at").bind(id).bind(a.id).bind(draft).bind(self.1.config.lifecycle.draft_lease_days as i32).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(json!({"id":draft,"lease_days":self.1.config.lifecycle.draft_lease_days}))
    }
}
