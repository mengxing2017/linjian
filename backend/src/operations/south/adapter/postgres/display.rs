use super::*;

impl DisplayStore for Repository {
    async fn display(&self, a: &Actor, s: Option<Uuid>) -> Result<Value> {
        let mut tx = read_transaction(&self.0).await?;
        let result = {
            auth_read(&mut tx, a, s, "member").await?;
            let s = school(s)?;
            let rows = effective_resources_with(&mut *tx, s).await?;
            let cfg = customer(&mut tx).await?;
            let enabled = cfg["enabled"] == true;
            let mut display = json!({"enabled":enabled});
            if enabled {
                display["note"] = cfg["note"].clone();
                display["contact_sources"] = json!({});
                for (kind, key) in [
                    ("business", "business_asset_id"),
                    ("join", "join_asset_id"),
                    ("service", "service_asset_id"),
                ] {
                    let asset = cfg[key].as_str().or(cfg["fallback_asset_id"].as_str());
                    display["contact_sources"][kind] = json!(if cfg[key].as_str().is_some() {
                        "dedicated"
                    } else if asset.is_some() {
                        "fallback"
                    } else {
                        "unavailable"
                    });
                    display[kind] = json!(asset.map(|_| format!(
                        "/api/v1/schools/{s}/customer-images/{kind}?revision={}",
                        cfg["revision"]
                    )));
                }
            }
            let home = services::home_catalog(&mut tx, s).await?;
            let now = chrono::Utc::now();
            let popups = home_popups::candidates(&mut tx, s, now).await?;
            let qrcode = home_popups::legacy_projection(&mut tx, s, &popups)
                .await?
                .or_else(|| rows.iter().find(|row| row["kind"] == "qrcode").cloned());
            let config = home_entries::config(&mut tx, s).await?;
            let entries = home_entries::display(&mut tx, s, &config, now, false).await?;
            json!({"id":"current","server_time":now,"home_entries":entries,"home_popups":popups,"shortcuts":home["shortcuts"],"config_token":home["token"],"qrcode":qrcode,"banners":rows.iter().filter(|r|r["kind"]=="banner").collect::<Vec<_>>(),"customer":display})
        };
        tx.commit().await?;
        Ok(result)
    }
}
