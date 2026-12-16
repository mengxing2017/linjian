use super::*;

type DownloadMetadata = (Uuid, Uuid, i64, String, String);

impl Repository {
    pub(super) async fn download_metadata(
        &self,
        actor: &Actor,
        scope: Uuid,
        request: &MediaRequest,
    ) -> Result<DownloadMetadata> {
        let started = std::time::Instant::now();
        let mut tx = read_transaction(&self.0).await?;
        let pool_wait_ms = started.elapsed().as_millis() as u64;
        let asset: Uuid = match request {
            MediaRequest::HomePopup { id, revision } => {
                home_popups::image(&mut tx, actor, scope, *id, Some(*revision)).await?
            }
            MediaRequest::HomeEntry { id, revision } => {
                home_entries::image(&mut tx, actor, scope, *id, *revision).await?
            }
            MediaRequest::Published(id) => {
                auth_read(&mut tx, actor, Some(scope), "member").await?;
                let resources = effective_resources_with(&mut *tx, scope).await?;
                if let Some(resource) = resources
                    .iter()
                    .find(|value| value["id"].as_str() == Some(&id.to_string()))
                {
                    let reference: ImageRef = serde_json::from_value(resource["image_ref"].clone())
                        .map_err(|_| Error::NotFound)?;
                    let ImageRef::Asset { id } = reference;
                    id
                } else {
                    home_popups::image(&mut tx, actor, scope, *id, None).await?
                }
            }
            MediaRequest::Customer(kind) => {
                auth_read(&mut tx, actor, Some(scope), "member").await?;
                let key = match kind.as_str() {
                    "business" => "business_asset_id",
                    "join" => "join_asset_id",
                    "service" => "service_asset_id",
                    _ => return Err(Error::NotFound),
                };
                let cfg = customer(&mut tx).await?;
                if cfg["enabled"] != true {
                    return Err(Error::NotFound);
                }
                let asset = cfg[key]
                    .as_str()
                    .or(cfg["fallback_asset_id"].as_str())
                    .and_then(|value| value.parse::<Uuid>().ok())
                    .ok_or(Error::NotFound)?;
                sqlx::query_scalar(
                    "SELECT id FROM operational_media WHERE id=$1 AND school_id IS NULL",
                )
                .bind(asset)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(Error::NotFound)?
            }
            MediaRequest::Resource(id) => {
                let kind: String = sqlx::query_scalar(
                    "SELECT CASE WHEN kind='home_popup' AND popup_style='qrcode' AND action->>'kind'='none'
                        AND popup_strategy IN ('always','daily','interval') THEN 'qrcode' ELSE kind END
                     FROM operation_resources WHERE id=$1 AND school_id=$2",
                )
                .bind(id)
                .bind(scope)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(Error::NotFound)?;
                if kind == "home_popup" {
                    return Err(Error::NotFound);
                }
                auth_read(
                    &mut tx,
                    actor,
                    Some(scope),
                    &format!(
                        "operation.{}.read",
                        if kind == "qrcode" { "qrcode" } else { "banner" }
                    ),
                )
                .await?;
                sqlx::query_scalar("SELECT m.id FROM operation_resources r JOIN operational_media m ON m.id::text=r.image_ref->>'id' AND m.school_id IS NOT DISTINCT FROM r.school_id WHERE r.id=$1 AND r.deleted_at IS NULL AND r.school_id=$2")
                    .bind(id).bind(scope).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?
            }
            MediaRequest::Feedback { case, media } => {
                auth_read(&mut tx, actor, Some(scope), "operation.feedback.read").await?;
                let path = format!("/api/v1/schools/{scope}/media/{media}");
                sqlx::query_scalar("SELECT m.id FROM media_assets m JOIN cases c ON c.school_id=m.school_id WHERE c.id=$1 AND c.school_id=$2 AND c.kind='feedback' AND c.deleted_at IS NULL AND c.images @> $3 AND m.id=$4")
                    .bind(case).bind(scope).bind(json!([path])).bind(media).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?
            }
            MediaRequest::Service {
                id,
                asset,
                version,
                channel,
            } => {
                services::media_asset(
                    &mut tx,
                    actor,
                    scope,
                    (*id, *asset, *version, channel.clone()),
                )
                .await?
            }
        };
        let metadata = sqlx::query_as("SELECT f.id,f.store_id,f.size_bytes,f.sha256,f.mime_type FROM file_assets f JOIN accounts a ON a.id=f.owner_id WHERE f.id=$1 AND f.state='ready' AND a.lifecycle_state='active'")
            .bind(asset).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        tx.commit().await?;
        tracing::debug!(request_id = %actor.request_id, pool_wait_ms, elapsed_ms = started.elapsed().as_millis() as u64, "operations media authorization");
        Ok(metadata)
    }
}
