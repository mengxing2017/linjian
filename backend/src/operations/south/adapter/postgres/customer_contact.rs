use super::*;

pub(super) async fn customer(tx: &mut Transaction<'_, Postgres>) -> Result<Value> {
    Ok(sqlx::query_scalar("SELECT to_jsonb(c)-'singleton'||jsonb_build_object('id','current') FROM customer_config c WHERE singleton").fetch_optional(&mut **tx).await?.unwrap_or(json!({"id":"current","revision":0,"enabled":false,"business_asset_id":null,"join_asset_id":null,"service_asset_id":null,"fallback_asset_id":null,"note":"添加客服微信后，请备注来意"})))
}

impl CustomerContactStore for Repository {
    async fn run_customer_contact(
        &self,
        a: &Actor,
        _scope: Option<Uuid>,
        c: CustomerCommand,
    ) -> Result<Value> {
        if let CustomerCommand::Save(input) = &c {
            let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
            auth(&mut tx, a, None, "admin").await?;
            let old = customer(&mut tx).await?;
            if old["revision"].as_i64() != Some(input.revision) {
                return Err(Error::Conflict);
            }
            tx.commit().await?;
            let repository = crate::schools::south::adapter::postgres::Repository(self.0.clone());
            let assets: std::collections::BTreeMap<_, _> = [
                ("business_asset_id", input.business_asset_id),
                ("join_asset_id", input.join_asset_id),
                ("service_asset_id", input.service_asset_id),
                ("fallback_asset_id", input.fallback_asset_id),
            ]
            .into_iter()
            .filter_map(|(field, asset)| {
                asset
                    .filter(|id| {
                        input.enabled || old[field].as_str() != Some(id.to_string().as_str())
                    })
                    .map(|id| (id, field))
            })
            .collect();
            for (asset, field) in assets {
                crate::schools::south::port::artwork::Store::prepare_contact_qr(
                    &repository,
                    a,
                    asset,
                    self.1.clone(),
                )
                .await
                .map_err(|error| match error {
                    Error::Invalid(message) => Error::Invalid(format!("{field}：{message}")),
                    error => error,
                })?;
            }
        }
        let mut tx = if matches!(c, CustomerCommand::Read) {
            read_transaction(&self.0).await?
        } else {
            crate::media::south::adapter::lifecycle::begin(&self.0).await?
        };
        let result = match c {
            CustomerCommand::Read => {
                auth_read(&mut tx, a, None, "admin").await?;
                customer(&mut tx).await?
            }
            CustomerCommand::Save(v) => {
                auth(&mut tx, a, None, "admin").await?;
                sqlx::query("SELECT pg_advisory_xact_lock(78234610244)")
                    .execute(&mut *tx)
                    .await?;
                let old = customer(&mut tx).await?;
                if old["revision"].as_i64() != Some(v.revision) {
                    return Err(Error::Conflict);
                }
                for (field, asset) in [
                    ("business_asset_id", v.business_asset_id),
                    ("join_asset_id", v.join_asset_id),
                    ("service_asset_id", v.service_asset_id),
                    ("fallback_asset_id", v.fallback_asset_id),
                ] {
                    let Some(id) = asset else { continue };
                    check_image(&mut tx, None, id).await?;
                    if !v.enabled && old[field].as_str() == Some(id.to_string().as_str()) {
                        continue;
                    }
                    let valid = sqlx::query("SELECT f.id FROM file_assets f JOIN operational_media m ON m.id=f.id JOIN contact_qr_validations q ON q.asset_id=f.id AND q.source_hash=f.sha256 WHERE f.id=$1 AND f.state='ready' AND f.school_id IS NULL AND m.school_id IS NULL AND f.purpose='operation_artwork' AND q.policy_version=$2 AND f.size_bytes BETWEEN 1 AND $3 AND f.width BETWEEN 256 AND 1600 AND f.height BETWEEN 256 AND 1600 FOR SHARE OF f,m,q")
                        .bind(id).bind(crate::media::domain::qr::POLICY_VERSION).bind(crate::media::domain::qr::MAX_BYTES as i64).fetch_optional(&mut *tx).await?;
                    require(
                        valid.is_some(),
                        &format!(
                            "{field}：请重新选择或验证静态 PNG/JPEG 二维码，≤512 KiB，短边≥256px、长边≤1600px"
                        ),
                    )?;
                }
                sqlx::query("INSERT INTO customer_config(singleton,enabled,business_asset_id,join_asset_id,service_asset_id,fallback_asset_id,note,revision,updated_by) VALUES(true,$1,$2,$3,$4,$5,$6,1,$7) ON CONFLICT(singleton) DO UPDATE SET enabled=$1,business_asset_id=$2,join_asset_id=$3,service_asset_id=$4,fallback_asset_id=$5,note=$6,revision=customer_config.revision+1,updated_at=now(),updated_by=$7").bind(v.enabled).bind(v.business_asset_id).bind(v.join_asset_id).bind(v.service_asset_id).bind(v.fallback_asset_id).bind(v.note).bind(a.id).execute(&mut *tx).await?;
                let current = customer(&mut tx).await?;
                audit(
                    &mut tx,
                    a,
                    None,
                    "resource.customer.save",
                    Uuid::nil(),
                    json!({"revision":current["revision"],"enabled":current["enabled"]}),
                )
                .await?;
                current
            }
        };
        tx.commit().await?;
        Ok(result)
    }
    async fn customer_contact_image(
        &self,
        actor: &Actor,
        school: Uuid,
        kind: String,
    ) -> Result<Media> {
        self.download(actor, school, MediaRequest::Customer(kind))
            .await
    }
}
