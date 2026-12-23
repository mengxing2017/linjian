use super::Repository;
use crate::source_access::{configuration::ConnectionConfig, domain::*};
use crate::{
    business::Actor,
    source_access::domain::school_binding::{BindingInput, SchoolRoute, SchoolRouteSettings},
};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

impl Repository {
    pub async fn school_connection(&self, school: Uuid) -> Result<Option<Uuid>> {
        Ok(sqlx::query_scalar(
            "SELECT connection_id FROM school_source_bindings WHERE school_id=$1",
        )
        .bind(school)
        .fetch_optional(&self.0)
        .await?)
    }
    pub async fn bindings(&self, a: &Actor, school: Uuid) -> Result<SchoolRouteSettings> {
        ensure(a.is_admin_browser() && a.platform_admin, "forbidden")?;
        let row = sqlx::query(
            "SELECT id,route_id,active,revision,checked_at,updated_at FROM school_source_bindings WHERE school_id=$1",
        )
        .bind(school)
        .fetch_optional(&self.0)
        .await?;
        let backlog: std::collections::BTreeMap<String,i64> = sqlx::query("SELECT CASE WHEN o.attempts=0 AND o.delivery_state IN ('ready','retry_wait') AND o.receipt_id IS NULL AND o.payload->>'event_type'='content.upsert' AND b.active=false THEN 'paused' ELSE o.delivery_state END AS delivery_state,count(*) AS count FROM forum_outbox o LEFT JOIN school_source_bindings b ON b.school_id=o.school_id WHERE o.school_id=$1 AND o.delivery_state NOT IN ('accepted','cancelled') GROUP BY 1").bind(school).fetch_all(&self.0).await?.iter().map(|r| (r.get("delivery_state"),r.get("count"))).collect();
        Ok(SchoolRouteSettings {
            backlog,
            binding: row.map(|row| SchoolRoute {
                id: row.get("id"),
                route_id: row.get("route_id"),
                active: row.get("active"),
                revision: row.get("revision"),
                checked_at: row.get("checked_at"),
                updated_at: row.get("updated_at"),
            }),
        })
    }
    pub async fn bind(
        &self,
        a: &Actor,
        school: Uuid,
        connection_id: Uuid,
        v: BindingInput,
        expected: i64,
        connection_revision: i64,
    ) -> Result<Value> {
        ensure(a.platform_admin, "forbidden")?;
        let mut tx = self.0.begin().await?;
        sqlx::query("SELECT set_config('linjian.source_actor_id',$1,true)")
            .bind(a.id.to_string())
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT id FROM schools WHERE id=$1 FOR UPDATE")
            .bind(school)
            .fetch_one(&mut *tx)
            .await?;
        let revision: Option<i64> =
            sqlx::query_scalar("SELECT revision FROM school_source_bindings WHERE school_id=$1")
                .bind(school)
                .fetch_optional(&mut *tx)
                .await?;
        ensure(revision.unwrap_or(0) == expected, "revision_conflict")?;
        let c=sqlx::query("SELECT c.*,v.id AS version FROM source_connections c JOIN source_connection_versions v ON connection_id=c.id AND v.revision=c.revision WHERE c.id=$1 FOR UPDATE OF c").bind(connection_id).fetch_one(&mut *tx).await?;
        ensure(
            c.get::<i64, _>("revision") == connection_revision,
            "revision_conflict",
        )?;
        if v.active {
            let current: Option<Uuid> = sqlx::query_scalar(
                "SELECT connection_id FROM source_active_configuration WHERE singleton",
            )
            .fetch_one(&mut *tx)
            .await?;
            ensure(current == Some(connection_id), "revision_conflict")?;
        }
        let source: Uuid = c.get("source_id");
        let base: String = c.get("origin");
        let owner:Option<Uuid>=sqlx::query_scalar("SELECT school_id FROM school_source_bindings WHERE origin=$1 AND source_id=$2 AND route_id=$3").bind(&base).bind(source).bind(&v.route_id).fetch_optional(&mut *tx).await?;
        ensure(owner.is_none_or(|s| s == school), "route_already_bound")?;
        let id:Uuid=sqlx::query_scalar("INSERT INTO school_source_bindings(id,school_id,connection_id,connection_version,source_id,origin,route_id,active,checked_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,CASE WHEN $8 THEN now() END) ON CONFLICT(school_id) DO UPDATE SET connection_id=$3,connection_version=$4,source_id=$5,origin=$6,route_id=$7,active=$8,checked_at=CASE WHEN $8 THEN now() END,updated_at=now(),revision=school_source_bindings.revision+1 RETURNING id").bind(Uuid::now_v7()).bind(school).bind(connection_id).bind(c.get::<Uuid,_>("version")).bind(source).bind(base).bind(&v.route_id).bind(v.active).fetch_one(&mut *tx).await.map_err(|error| match &error { sqlx::Error::Database(db) if db.is_unique_violation() => Fault("route_already_bound"), _ => Fault("temporarily_unavailable") })?;
        crate::audit::south::adapter::postgres::record(
            &mut tx,
            a,
            school,
            "source.binding.save",
            id,
            json!({"active":v.active,"revision":expected+1,"route_id":v.route_id}),
        )
        .await
        .map_err(|_| Fault("temporarily_unavailable"))?;
        tx.commit().await?;
        Ok(json!({"id":id,"revision":expected+1}))
    }
}

impl crate::source_access::south::port::SchoolBindingStore for Repository {
    async fn bindings(&self, actor: &Actor, school: Uuid) -> Result<SchoolRouteSettings> {
        Self::bindings(self, actor, school).await
    }
    async fn school_connection(&self, school: Uuid) -> Result<Option<Uuid>> {
        Self::school_connection(self, school).await
    }
    async fn configured_connection(&self, config: &ConnectionConfig) -> Result<Option<Value>> {
        Self::configured_connection(self, config).await
    }
    async fn connection(&self, id: Uuid) -> Result<Value> {
        Self::connection(self, id).await
    }
    async fn bind(
        &self,
        actor: &Actor,
        school: Uuid,
        connection: Uuid,
        input: BindingInput,
        expected: i64,
        connection_revision: i64,
    ) -> Result<Value> {
        Self::bind(
            self,
            actor,
            school,
            connection,
            input,
            expected,
            connection_revision,
        )
        .await
    }
}
