use super::Failure;
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{collections::HashMap, io::Cursor, path::Path};
use uuid::Uuid;

pub fn samples(output: &Path) -> Result<(), Failure> {
    std::fs::create_dir(output)?;
    let mut manifest = serde_json::Map::new();
    for (name, width, height, format) in [
        ("small", 512, 512, image::ImageFormat::Png),
        ("medium", 1600, 1200, image::ImageFormat::Jpeg),
        ("large", 1280, 1280, image::ImageFormat::Png),
    ] {
        let mut seed = 20261206_u32;
        let pixels = image::RgbImage::from_fn(width, height, |_, _| {
            image::Rgb(std::array::from_fn(|_| {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                seed as u8
            }))
        });
        let mut encoded = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(pixels).write_to(&mut encoded, format)?;
        let bytes = encoded.into_inner();
        if bytes.len() > 5 * 1024 * 1024 {
            return Err("synthetic image exceeds upload limit".into());
        }
        manifest.insert(name.into(), json!({"width":width,"height":height,"format":format!("{format:?}"),
            "bytes":bytes.len(),"sha256":linjian_api::media::south::adapter::filesystem::digest(&bytes)}));
        std::fs::write(output.join(format!("{name}.bin")), bytes)?;
    }
    super::fixture::private_json(&output.join("samples.json"), &Value::Object(manifest))?;
    Ok(())
}

pub async fn verify(pool: &PgPool, entries: &HashMap<String, Value>) -> Result<Value, Failure> {
    let mut mismatches = 0;
    let mut successful_uploads = 0;
    let mut committed_without_success = 0;
    let mut checked_posts = 0;
    let mut unverified_downloads = 0;
    for entry in entries.values() {
        let Some(uploads) = entry["uploads"].as_array() else {
            continue;
        };
        let owner = entry["actor"]
            .as_str()
            .ok_or("missing image owner")?
            .parse::<Uuid>()?;
        let school = entry["school"]
            .as_str()
            .ok_or("missing image school")?
            .parse::<Uuid>()?;
        let mut ids = Vec::new();
        for upload in uploads {
            let key = upload["key"]
                .as_str()
                .ok_or("missing image key")?
                .parse::<Uuid>()?;
            let stored: Option<Value> = sqlx::query_scalar("SELECT jsonb_build_object('id',id,'input_digest',upload_sha256,'output_digest',sha256,'valid',state='ready' AND mime_type='image/jpeg' AND size_bytes BETWEEN 1 AND 1048576 AND processing_version='post_jpeg_v2') FROM file_assets WHERE owner_id=$1 AND school_id=$2 AND purpose='post_image' AND idempotency_key=$3")
                .bind(owner).bind(school).bind(key).fetch_optional(pool).await?;
            if upload["ok"] == true {
                successful_uploads += 1;
                if let Some(stored) = stored {
                    if stored["id"] != upload["id"]
                        || stored["input_digest"] != upload["input_digest"]
                        || (upload["output_digest"].is_string()
                            && stored["output_digest"] != upload["output_digest"])
                        || stored["valid"] != true
                    {
                        mismatches += 1;
                    }
                    if !upload["output_digest"].is_string() {
                        unverified_downloads += 1;
                    }
                    ids.push(
                        upload["id"]
                            .as_str()
                            .ok_or("missing uploaded image id")?
                            .parse::<Uuid>()?,
                    );
                } else {
                    mismatches += 1;
                }
            } else if stored.is_some() {
                committed_without_success += 1;
            }
        }
        if entry["ok"] == true {
            checked_posts += 1;
            let post = entry["id"]
                .as_str()
                .ok_or("missing image post")?
                .parse::<Uuid>()?;
            let actual: Vec<Uuid> = sqlx::query_scalar(
                "SELECT asset_id FROM post_images WHERE post_id=$1 ORDER BY position",
            )
            .bind(post)
            .fetch_all(pool)
            .await?;
            let references: i64 = sqlx::query_scalar("SELECT count(*) FROM file_asset_references WHERE object_type='posts' AND object_id=$1 AND asset_id=ANY($2)")
                .bind(post).bind(&ids).fetch_one(pool).await?;
            if ids.is_empty() || actual != ids || references != ids.len() as i64 {
                mismatches += 1;
            }
        }
    }
    Ok(
        json!({"successful_uploads":successful_uploads,"checked_posts":checked_posts,
        "metadata_hash_or_reference_mismatches":mismatches,
        "unverified_downloads":unverified_downloads,
        "committed_uploads_without_success_response":committed_without_success,
        "integrity_passed":mismatches==0 && committed_without_success==0 && unverified_downloads==0}),
    )
}
