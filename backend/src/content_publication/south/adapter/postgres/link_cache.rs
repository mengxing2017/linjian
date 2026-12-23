use super::*;

impl Repository {
    pub async fn cached_link(&self, w: &Preparation) -> Result<Option<Link>> {
        let key = w.policy.cache_key(w.school, w.post, &w.title, &w.content);
        let row=sqlx::query("SELECT link,generated_at,expires_at FROM miniapp_link_assets WHERE cache_key=$1 AND (expires_at IS NULL OR expires_at>now()+make_interval(secs=>$2)) ORDER BY generated_at DESC,id DESC LIMIT 1")
            .bind(&key).bind(w.policy.min_remaining as f64).fetch_optional(&self.0).await?;
        Ok(row.map(|r| Link {
            value: r.get("link"),
            generated_at: r.get("generated_at"),
            expires_at: r.get("expires_at"),
        }))
    }
    pub async fn reserve_link(&self, w: &Preparation) -> Result<bool> {
        let result=sqlx::query("INSERT INTO miniapp_link_leases(cache_key,lease_token,lease_until) VALUES($1,$2,now()+interval '90 seconds') ON CONFLICT(cache_key) DO UPDATE SET lease_token=excluded.lease_token,lease_until=excluded.lease_until WHERE miniapp_link_leases.lease_until<now()")
            .bind(w.policy.cache_key(w.school,w.post,&w.title,&w.content)).bind(w.token).execute(&self.0).await?;
        Ok(result.rows_affected() > 0)
    }
}
