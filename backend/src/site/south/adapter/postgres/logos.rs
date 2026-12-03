use super::*;
use crate::media::south::adapter::filesystem::digest;
use crate::site::logo::TRANSFORMER_VERSION;

pub async fn cleanup_logos(tx: &mut Transaction<'_, Postgres>, batch: i64) -> Result<()> {
    crate::business::require((1..=1000).contains(&batch), "Logo 清理批次无效")?;
    let preparations: Vec<Uuid> = sqlx::query_scalar("SELECT p.asset_id FROM site_logo_preparations p WHERE p.created_at<now()-interval '1 day' AND NOT EXISTS(SELECT 1 FROM site_settings s WHERE s.logo_asset_id=p.asset_id) LIMIT $1 FOR UPDATE SKIP LOCKED")
        .bind(batch).fetch_all(&mut **tx).await?;
    sqlx::query("DELETE FROM site_logo_preparations p WHERE asset_id=ANY($1) AND NOT EXISTS(SELECT 1 FROM site_settings s WHERE s.logo_asset_id=p.asset_id)")
        .bind(&preparations).execute(&mut **tx).await?;
    let variants: Vec<String> = sqlx::query_scalar("SELECT v.hash || ':' || v.variant FROM site_logo_variants v WHERE v.created_at<now()-interval '1 day' AND (v.published_at IS NULL OR v.last_published_at<now()-interval '30 days') AND NOT EXISTS(SELECT 1 FROM site_logo_preparations p WHERE (v.hash,v.variant) IN ((p.miniapp_hash,'miniapp'),(p.web_hash,'web'),(p.large_hash,'web-large'))) LIMIT $1 FOR UPDATE SKIP LOCKED")
        .bind(batch).fetch_all(&mut **tx).await?;
    sqlx::query("DELETE FROM site_logo_variants v WHERE v.hash || ':' || v.variant=ANY($1) AND v.created_at<now()-interval '1 day' AND (v.published_at IS NULL OR v.last_published_at<now()-interval '30 days') AND NOT EXISTS(SELECT 1 FROM site_logo_preparations p WHERE (v.hash,v.variant) IN ((p.miniapp_hash,'miniapp'),(p.web_hash,'web'),(p.large_hash,'web-large')))")
        .bind(&variants).execute(&mut **tx).await?;
    Ok(())
}

#[derive(Default)]
pub(super) struct LogoUrls {
    pub miniapp: Option<String>,
    pub web: Option<String>,
    pub large: Option<String>,
}

impl LogoUrls {
    pub fn public(self, mut value: PublicSiteSettings) -> PublicSiteSettings {
        value.miniapp_logo_url = self.miniapp;
        value.web_logo_url = self.web;
        value.web_logo_large_url = self.large;
        if value.web_logo_url.is_some() {
            value.logo_url = value.web_logo_url.clone();
        }
        value
    }

    pub fn admin(self, mut value: AdminSiteSettings) -> AdminSiteSettings {
        value.miniapp_logo_url = self.miniapp;
        value.web_logo_url = self.web;
        value.web_logo_large_url = self.large;
        if value.web_logo_url.is_some() {
            value.logo_url = value.web_logo_url.clone();
        }
        value
    }
}

pub(super) async fn urls(conn: &mut PgConnection, asset: Option<Uuid>) -> Result<LogoUrls> {
    let row = sqlx::query("SELECT p.miniapp_hash,p.web_hash,p.large_hash FROM site_logo_preparations p WHERE p.asset_id=$1 AND p.transformer_version=$2 AND NOT EXISTS (SELECT 1 FROM (VALUES(p.miniapp_hash,'miniapp'),(p.web_hash,'web'),(p.large_hash,'web-large')) AS expected(hash,variant) LEFT JOIN site_logo_variants v ON v.hash=expected.hash AND v.variant=expected.variant WHERE v.published_at IS NULL)")
        .bind(asset).bind(TRANSFORMER_VERSION).fetch_optional(conn).await?;
    Ok(match row {
        Some(row) => LogoUrls {
            miniapp: Some(path(row.get("miniapp_hash"), "miniapp")),
            web: Some(path(row.get("web_hash"), "web")),
            large: Some(path(row.get("large_hash"), "web-large")),
        },
        None => LogoUrls::default(),
    })
}

fn path(hash: String, variant: &str) -> String {
    format!("/api/v1/site-branding/logos/{hash}/{variant}.png")
}

impl Repository {
    pub async fn prepare_logo(&self, actor: &Actor, asset: Uuid) -> Result<Value> {
        let mut tx = self.0.begin().await?;
        sqlx::query("SET LOCAL lock_timeout='2s'")
            .execute(&mut *tx)
            .await?;
        crate::schools::south::adapter::postgres::preview::platform(&mut tx, actor).await?;
        let source = sqlx::query("SELECT f.sha256,f.size_bytes,f.width,f.height,f.store_id FROM file_assets f JOIN operational_media m ON m.id=f.id WHERE f.id=$1 AND f.purpose='operation_artwork' AND f.state='ready' AND f.school_id IS NULL AND m.school_id IS NULL FOR KEY SHARE OF f")
            .bind(asset).fetch_optional(&mut *tx).await?
            .ok_or_else(|| Error::Invalid("平台 Logo 无效或不可用".into()))?;
        let hash: String = source.get("sha256");
        let limits = &self.1.config.upload;
        let source_size: i64 = source.get("size_bytes");
        let width: i32 = source.get("width");
        let height: i32 = source.get("height");
        crate::business::require(
            source_size > 0 && source_size <= (2 * 1024 * 1024).min(limits.max_image_bytes) as i64,
            "Logo 超过图片大小限制",
        )?;
        crate::business::require(
            width > 0
                && height > 0
                && width as u32 <= limits.max_width
                && height as u32 <= limits.max_height
                && width as u64 * height as u64 <= limits.max_pixels,
            "Logo 超过图片尺寸限制",
        )?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("linjian.site-logo:{hash}:{TRANSFORMER_VERSION}"))
            .execute(&mut *tx)
            .await?;
        let ready: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM site_logo_preparations p WHERE p.asset_id=$1 AND p.source_hash=$2 AND p.transformer_version=$3 AND (SELECT count(*) FROM site_logo_variants v WHERE (v.hash,v.variant) IN ((p.miniapp_hash,'miniapp'),(p.web_hash,'web'),(p.large_hash,'web-large')))=3)")
            .bind(asset).bind(&hash).bind(TRANSFORMER_VERSION).fetch_one(&mut *tx).await?;
        if !ready {
            let size: i64 = source.get("size_bytes");
            crate::business::require((1..=2 * 1024 * 1024).contains(&size), "Logo 不能超过 2 MiB")?;
            let reuse = sqlx::query("SELECT miniapp_hash,web_hash,large_hash FROM site_logo_preparations p WHERE source_hash=$1 AND transformer_version=$2 AND (SELECT count(*) FROM site_logo_variants v WHERE (v.hash,v.variant) IN ((p.miniapp_hash,'miniapp'),(p.web_hash,'web'),(p.large_hash,'web-large')))=3 LIMIT 1")
                .bind(&hash).bind(TRANSFORMER_VERSION).fetch_optional(&mut *tx).await?;
            let hashes = if let Some(row) = reuse {
                vec![
                    row.get::<String, _>("miniapp_hash"),
                    row.get("web_hash"),
                    row.get("large_hash"),
                ]
            } else {
                let bytes = self
                    .1
                    .read(source.get("store_id"), asset, size, hash.clone())
                    .await?;
                let images = self.1.site_logo(bytes).await?;
                let hashes: Vec<String> = images.iter().map(|image| digest(&image.bytes)).collect();
                for image in images {
                    sqlx::query("INSERT INTO site_logo_variants(hash,variant,width,bytes) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING")
                        .bind(digest(&image.bytes)).bind(image.variant).bind(image.width as i32).bind(image.bytes)
                        .execute(&mut *tx).await?;
                }
                hashes
            };
            sqlx::query("INSERT INTO site_logo_preparations(asset_id,source_hash,transformer_version,miniapp_hash,web_hash,large_hash) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(asset_id) DO UPDATE SET source_hash=excluded.source_hash,transformer_version=excluded.transformer_version,miniapp_hash=excluded.miniapp_hash,web_hash=excluded.web_hash,large_hash=excluded.large_hash")
                .bind(asset).bind(hash).bind(TRANSFORMER_VERSION).bind(&hashes[0]).bind(&hashes[1]).bind(&hashes[2]).execute(&mut *tx).await?;
        }
        let variants: Vec<Value> = sqlx::query_scalar("SELECT jsonb_build_object('variant',v.variant,'width',v.width,'height',v.width,'size_bytes',octet_length(v.bytes)) FROM site_logo_variants v JOIN site_logo_preparations p ON (v.hash,v.variant) IN ((p.miniapp_hash,'miniapp'),(p.web_hash,'web'),(p.large_hash,'web-large')) WHERE p.asset_id=$1 ORDER BY v.width")
            .bind(asset).fetch_all(&mut *tx).await?;
        let current: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM site_settings WHERE logo_asset_id=$1)")
                .bind(asset)
                .fetch_one(&mut *tx)
                .await?;
        if current {
            publish(&mut tx, Some(asset)).await?;
        }
        tx.commit().await?;
        Ok(json!({"asset_id":asset,"variants":variants}))
    }

    pub async fn logo_variant(&self, hash: &str, variant: &str) -> Result<(String, Vec<u8>)> {
        if hash.len() != 64
            || !hash
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            || !matches!(variant, "miniapp.png" | "web.png" | "web-large.png")
        {
            return Err(Error::NotFound);
        }
        let bytes = sqlx::query_scalar("SELECT bytes FROM site_logo_variants WHERE hash=$1 AND variant=$2 AND published_at IS NOT NULL")
            .bind(hash).bind(variant.trim_end_matches(".png"));
        let key = format!("{hash}:{variant}");
        {
            let cache = self.1.site_logos.lock().await;
            if let Some((_, bytes)) = cache.iter().find(|(cached, _)| cached == &key) {
                return Ok(("image/png".into(), bytes.clone()));
            }
        }
        // Never serialize unrelated cached logo reads behind a database wait.
        let bytes: Vec<u8> = bytes
            .fetch_optional(&self.0)
            .await?
            .ok_or(Error::NotFound)?;
        if bytes.len() <= LOGO_CACHE_BYTES {
            let mut cache = self.1.site_logos.lock().await;
            if let Some((_, cached)) = cache.iter().find(|(cached, _)| cached == &key) {
                return Ok(("image/png".into(), cached.clone()));
            }
            cache_logo(&mut cache, key, &bytes);
        }
        Ok(("image/png".into(), bytes))
    }
}

pub(super) async fn publish(tx: &mut Transaction<'_, Postgres>, asset: Option<Uuid>) -> Result<()> {
    let Some(asset) = asset else { return Ok(()) };
    sqlx::query("SELECT asset_id FROM site_logo_preparations WHERE asset_id=$1 AND transformer_version=$2 FOR KEY SHARE")
        .bind(asset).bind(TRANSFORMER_VERSION).fetch_optional(&mut **tx).await?
        .ok_or_else(|| Error::Invalid("请先准备符合要求的 Logo 图片".into()))?;
    let rows = sqlx::query("UPDATE site_logo_variants v SET published_at=coalesce(published_at,now()),last_published_at=now() FROM site_logo_preparations p WHERE p.asset_id=$1 AND p.transformer_version=$2 AND (v.hash,v.variant) IN ((p.miniapp_hash,'miniapp'),(p.web_hash,'web'),(p.large_hash,'web-large'))")
        .bind(asset).bind(TRANSFORMER_VERSION).execute(&mut **tx).await?.rows_affected();
    crate::business::require(rows == 3, "请先准备符合要求的 Logo 图片")
}

const LOGO_CACHE_BYTES: usize = 4 * 1024 * 1024;
fn cache_logo(
    cache: &mut std::collections::VecDeque<(String, Vec<u8>)>,
    key: String,
    bytes: &[u8],
) {
    // An oversized entry cannot fit even when eviction empties the cache.
    if bytes.len() > LOGO_CACHE_BYTES {
        return;
    }
    while cache.len() >= 24
        || cache.iter().map(|(_, value)| value.len()).sum::<usize>() + bytes.len()
            > LOGO_CACHE_BYTES
    {
        cache.pop_front();
    }
    cache.push_back((key, bytes.to_vec()));
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn oversized_logo_bypasses_cache_without_evicting_or_looping() {
        let mut cache = std::collections::VecDeque::from([("existing".into(), vec![1])]);
        cache_logo(
            &mut cache,
            "oversized".into(),
            &vec![0; LOGO_CACHE_BYTES + 1],
        );
        assert_eq!(cache.len(), 1);
        assert_eq!(cache[0].0, "existing");
        cache_logo(&mut cache, "normal".into(), &[2]);
        assert_eq!(cache.len(), 2);
    }
}
