use super::{Repository, preview};
use crate::{
    business::{Actor, Error, Result, require},
    schools::{domain::ImageRef, south::port::artwork::Store},
};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;
impl Store for Repository {
    async fn prepare_contact_qr(
        &self,
        actor: &Actor,
        asset: Uuid,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<Value> {
        actor.platform()?;
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        preview::platform(&mut tx, actor).await?;
        let row = sqlx::query("SELECT f.sha256,f.size_bytes,f.store_id,EXISTS(SELECT 1 FROM contact_qr_validations q WHERE q.asset_id=f.id AND q.source_hash=f.sha256 AND q.policy_version=$2) AS validated FROM file_assets f JOIN operational_media m ON m.id=f.id WHERE f.id=$1 AND f.state='ready' AND f.purpose='operation_artwork' AND f.school_id IS NULL AND m.school_id IS NULL FOR SHARE OF f,m")
            .bind(asset).bind(crate::media::domain::qr::POLICY_VERSION).fetch_optional(&mut *tx).await?.ok_or(Error::Forbidden)?;
        let hash: String = row.get("sha256");
        let size: i64 = row.get("size_bytes");
        require(
            size > 0 && size <= crate::media::domain::qr::MAX_BYTES as i64,
            "二维码图片不能超过 512 KiB",
        )?;
        if row.get::<bool, _>("validated") {
            tx.commit().await?;
            return Ok(
                json!({"id":asset,"policy_version":crate::media::domain::qr::POLICY_VERSION}),
            );
        }
        let store = row.get("store_id");
        tx.commit().await?;
        let bytes = files.read(store, asset, size, hash.clone()).await?;
        files.validate_qr(bytes).await?;
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        preview::platform(&mut tx, actor).await?;
        let current = sqlx::query("SELECT id FROM file_assets WHERE id=$1 AND sha256=$2 AND state='ready' AND school_id IS NULL FOR SHARE")
            .bind(asset).bind(&hash).fetch_optional(&mut *tx).await?;
        require(current.is_some(), "素材已变化，请重新选择")?;
        sqlx::query("INSERT INTO contact_qr_validations(asset_id,source_hash,policy_version) VALUES($1,$2,$3) ON CONFLICT(asset_id) DO UPDATE SET source_hash=excluded.source_hash,policy_version=excluded.policy_version,validated_at=now()")
            .bind(asset).bind(hash).bind(crate::media::domain::qr::POLICY_VERSION).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(json!({"id":asset,"policy_version":crate::media::domain::qr::POLICY_VERSION}))
    }
    async fn upload(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        bytes: Vec<u8>,
        context: &str,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<Value> {
        crate::media::south::adapter::postgres::Repository(self.0.clone(), files)
            .upload_scoped(a, s, "operation_artwork", bytes, Uuid::new_v4(), context)
            .await
    }

    async fn media_list(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        page: crate::business::Page,
        context: &str,
    ) -> Result<Vec<Value>> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        let prefix = crate::schools::domain::permissions::artwork_context(context, false)?;
        preview::authorize(&mut tx, a, s, context).await?;
        let (limit, offset) = page.fetch_bounds()?;
        Ok(sqlx::query_scalar("SELECT jsonb_build_object('id',id,'image_ref',jsonb_build_object('kind','asset','id',id),'width',width,'height',height,'size_bytes',size_bytes,'mime_type',mime_type,'created_at',created_at,'url',CASE WHEN school_id IS NULL THEN '/api/v1/platform/resource-artwork/' ELSE '/api/v1/schools/'||school_id||'/resource-artwork/' END||id||CASE WHEN school_id IS NOT NULL THEN '?context='||$5::text ELSE '' END) FROM operational_media m WHERE school_id IS NOT DISTINCT FROM $1 AND EXISTS(SELECT 1 FROM file_assets f WHERE f.id=m.id AND f.artwork_permission LIKE $4) ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3").bind(s).bind(limit).bind(offset).bind(format!("{prefix}%")).bind(context).fetch_all(&mut *tx).await?)
    }
    async fn media(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        id: Uuid,
        published: bool,
        context: &str,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<(String, Vec<u8>)> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        preview::authorize(&mut tx, a, s, if published { "member" } else { context }).await?;
        let row=if published{
 let s=s.ok_or(Error::Forbidden)?;
 let resources=crate::operations::south::adapter::postgres::effective_resources(&self.0,s).await?;
 let resource=resources.iter().find(|v|v["id"].as_str()==Some(&id.to_string())).ok_or(Error::NotFound)?;
 let image:ImageRef=serde_json::from_value(resource["image_ref"].clone()).map_err(|_|Error::NotFound)?;
 let ImageRef::Asset{id:asset}=image;
 sqlx::query("SELECT id FROM operational_media WHERE id=$1 AND (school_id=$2 OR school_id IS NULL)").bind(asset).bind(s).fetch_optional(&mut *tx).await?
 }else{let prefix=crate::schools::domain::permissions::artwork_context(context, false)?;sqlx::query("SELECT id FROM operational_media m WHERE id=$1 AND school_id IS NOT DISTINCT FROM $2 AND EXISTS(SELECT 1 FROM file_assets f WHERE f.id=m.id AND f.artwork_permission LIKE $3)").bind(id).bind(s).bind(format!("{prefix}%")).fetch_optional(&mut *tx).await?}.ok_or(Error::NotFound)?;
        crate::media::south::adapter::postgres::Repository(self.0.clone(), files)
            .read(row.get("id"))
            .await
    }
}
