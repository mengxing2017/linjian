use super::Repository;
use crate::business::Actor;
use crate::source_access::{configuration::ConnectionConfig, domain::*};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

impl Repository {
    pub async fn publish_environment(&self) -> Result<()> {
        let config = ConnectionConfig::from_env()?;
        let (origin, key) = config
            .as_ref()
            .map(|c| (c.origin.as_str(), c.key_id.as_str()))
            .unwrap_or(("", ""));
        sqlx::query("UPDATE source_active_configuration SET connection_id=(SELECT id FROM source_connections WHERE origin=$1 AND key_id=$2 AND checked_at IS NOT NULL ORDER BY created_at,id LIMIT 1),updated_at=now() WHERE singleton AND connection_id IS DISTINCT FROM (SELECT id FROM source_connections WHERE origin=$1 AND key_id=$2 AND checked_at IS NOT NULL ORDER BY created_at,id LIMIT 1)").bind(origin).bind(key).execute(&self.0).await?;
        Ok(())
    }
    pub async fn connection(&self, id: Uuid) -> Result<Value> {
        sqlx::query_scalar(
            "SELECT to_jsonb(c)-'source_id'-'capability' FROM source_connections c WHERE id=$1",
        )
        .bind(id)
        .fetch_optional(&self.0)
        .await?
        .ok_or(Fault("not_found"))
    }
    pub async fn configured_connection(&self, config: &ConnectionConfig) -> Result<Option<Value>> {
        Ok(sqlx::query_scalar("SELECT to_jsonb(c)-'source_id'-'capability' FROM source_connections c WHERE origin=$1 AND key_id=$2 ORDER BY created_at,id LIMIT 1").bind(&config.origin).bind(&config.key_id).fetch_optional(&self.0).await?)
    }
    pub async fn save(
        &self,
        a: &Actor,
        config: ConnectionConfig,
        source: Uuid,
        cap: Value,
    ) -> Result<Value> {
        ensure(a.platform_admin, "forbidden")?;
        let mut tx = self.0.begin().await?;
        sqlx::query("SELECT set_config('linjian.source_actor_id',$1,true)")
            .bind(a.id.to_string())
            .execute(&mut *tx)
            .await?;
        // Concurrent verification of the same configured caller reuses its existing connection.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("{}:{}", config.origin, config.key_id))
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT s.id FROM schools s JOIN school_source_bindings b ON b.school_id=s.id ORDER BY s.id FOR UPDATE OF s").fetch_all(&mut *tx).await?;
        let old = sqlx::query("SELECT id,source_id FROM source_connections WHERE origin=$1 AND key_id=$2 ORDER BY created_at,id LIMIT 1 FOR UPDATE").bind(&config.origin).bind(&config.key_id).fetch_optional(&mut *tx).await?;
        let id = if let Some(old) = old {
            ensure(source == old.get::<Uuid, _>("source_id"), "invalid_request")?;
            old.get("id")
        } else {
            Uuid::now_v7()
        };
        let rev:i64=sqlx::query_scalar("INSERT INTO source_connections(id,name,source_id,origin,key_id,checked_at,expires_at,capability) VALUES($1,'WeKeeper',$2,$3,$4,now(),now()+interval '60 seconds',$5) ON CONFLICT(id) DO UPDATE SET checked_at=now(),expires_at=now()+interval '60 seconds',capability=$5,revision=source_connections.revision+1,updated_at=now() RETURNING revision").bind(id).bind(source).bind(&config.origin).bind(&config.key_id).bind(cap).fetch_one(&mut *tx).await?;
        let version = Uuid::now_v7();
        sqlx::query("INSERT INTO source_connection_versions(id,connection_id,revision,source_id,origin,key_id) VALUES($1,$2,$3,$4,$5,$6)").bind(version).bind(id).bind(rev).bind(source).bind(&config.origin).bind(&config.key_id).execute(&mut *tx).await?;
        sqlx::query("UPDATE school_source_bindings SET connection_version=$2,revision=revision+1,updated_at=now() WHERE connection_id=$1").bind(id).bind(version).execute(&mut *tx).await?;
        sqlx::query("UPDATE source_active_configuration SET connection_id=$1,updated_at=now() WHERE singleton").bind(id).execute(&mut *tx).await?;
        sqlx::query("UPDATE forum_outbox o SET blocked_reason=NULL,blocked_at=NULL,next_attempt_at=now(),delivery_state='ready' FROM source_connection_versions v WHERE o.connection_version=v.id AND v.origin=$1 AND v.key_id=$2 AND v.source_id=$3 AND o.schema_version=2 AND o.lease_token IS NULL AND o.blocked_reason IN ('authentication_failed','credential_unavailable','source_disabled','wekeeper_not_configured')").bind(&config.origin).bind(&config.key_id).bind(source).execute(&mut *tx).await?;
        crate::audit::south::adapter::postgres::record(
            &mut tx,
            a,
            Uuid::nil(),
            "source.connection.save",
            id,
            json!({"revision":rev}),
        )
        .await
        .map_err(|_| Fault("temporarily_unavailable"))?;
        tx.commit().await?;
        Ok(json!({"id":id,"revision":rev}))
    }
}

impl crate::source_access::south::port::ConnectionStore for Repository {
    async fn configured_connection(&self, config: &ConnectionConfig) -> Result<Option<Value>> {
        Self::configured_connection(self, config).await
    }
    async fn save(
        &self,
        actor: &Actor,
        config: ConnectionConfig,
        source: Uuid,
        capability: Value,
    ) -> Result<Value> {
        Self::save(self, actor, config, source, capability).await
    }
}
