use super::*;
use crate::business::require;
use sqlx::{Connection, Row};

impl Repository {
    pub(super) async fn upload_document(&self, actor: &Actor, bytes: Vec<u8>) -> Result<Value> {
        let settings = &self.settings;
        let permit = self
            .decode
            .clone()
            .try_acquire_owned()
            .map_err(|_| Error::RateLimited)?;
        let mut tx = self.pool.begin().await?;
        own_session(&mut tx, actor)
            .await?
            .ok_or(Error::Policy("school_change_unbound"))?;
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM miniapp_school_change_documents WHERE owner_id=$1 AND request_id IS NULL AND state IN ('uploading','ready') AND expires_at>now()")
            .bind(actor.id).fetch_one(&mut *tx).await?;
        if count >= settings.policy.max_unbound_documents {
            return Err(Error::RateLimited);
        }
        tx.commit().await?;
        let bytes = super::super::private_files::normalize(bytes, &settings.policy, permit).await?;
        let mut file_lock = crate::media::south::adapter::lifecycle::FileLock::shared_key(
            &self.pool,
            settings.files.store_id.as_u64_pair().0 as i64,
        )
        .await?;
        let mut tx = file_lock.connection.begin().await?;
        own_session(&mut tx, actor)
            .await?
            .ok_or(Error::Policy("school_change_unbound"))?;
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM miniapp_school_change_documents WHERE owner_id=$1 AND request_id IS NULL AND state IN ('uploading','ready') AND expires_at>now()")
            .bind(actor.id).fetch_one(&mut *tx).await?;
        if count >= settings.policy.max_unbound_documents {
            return Err(Error::RateLimited);
        }
        let id = Uuid::now_v7();
        sqlx::query("INSERT INTO miniapp_school_change_documents(id,owner_id,state,mime,size_bytes,sha256,store_id,expires_at) VALUES($1,$2,'uploading','image/png',$3,$4,$5,now()+$6::bigint*interval '1 second')")
            .bind(id).bind(actor.id).bind(bytes.len() as i64).bind(crate::media::south::adapter::filesystem::digest(&bytes)).bind(settings.files.store_id).bind(settings.policy.temporary_seconds).execute(&mut *tx).await?;
        tx.commit().await?;
        let size = bytes.len();
        file_lock = settings.files.write_guarded(id, bytes, file_lock).await?;
        let mut tx = file_lock.connection.begin().await?;
        own_session(&mut tx, actor)
            .await?
            .ok_or(Error::Policy("school_change_unbound"))?;
        sqlx::query("SELECT id FROM miniapp_school_change_documents WHERE id=$1 AND state='uploading' AND expires_at>now() FOR UPDATE").bind(id).fetch_optional(&mut *tx).await?.ok_or(Error::Policy("school_change_document_unavailable"))?;
        sqlx::query("UPDATE miniapp_school_change_documents SET state='ready' WHERE id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        event(
            &mut tx,
            None,
            Some(id),
            Some(actor.id),
            "uploaded",
            "user",
            settings.policy.audit_retention_seconds,
        )
        .await?;
        tx.commit().await?;
        file_lock.release().await?;
        Ok(json!({"id":id,"mime":"image/png","size_bytes":size,"available":true}))
    }
    pub(super) async fn read_document(
        &self,
        actor: &Actor,
        id: Uuid,
        request: Option<Uuid>,
    ) -> Result<Vec<u8>> {
        let metadata = self.document_metadata(actor, id, request, None).await?;
        // No transaction or pool connection spans filesystem IO. Revalidate the
        // current authorization and retention before releasing sensitive bytes.
        let bytes = self
            .settings
            .files
            .read(metadata.1, id, metadata.2, metadata.3.clone())
            .await?;
        self.document_metadata(actor, id, request, Some(&metadata))
            .await?;
        Ok(bytes)
    }

    async fn document_metadata(
        &self,
        actor: &Actor,
        id: Uuid,
        request: Option<Uuid>,
        expected: Option<&(Option<Uuid>, Uuid, i64, String)>,
    ) -> Result<(Option<Uuid>, Uuid, i64, String)> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            .execute(&mut *tx)
            .await?;
        if request.is_some() {
            school_binding::platform_session(&mut tx, actor).await?;
        } else {
            own_read_session(&mut tx, actor).await?;
        }
        let row = sqlx::query("SELECT d.request_id,d.state,d.expires_at,d.purge_after,d.store_id,d.size_bytes,d.sha256,a.lifecycle_state,r.status AS request_status,r.closed_at,r.review_due_at,r.document_retention_seconds,r.audit_retention_seconds FROM miniapp_school_change_documents d JOIN accounts a ON a.id=d.owner_id LEFT JOIN miniapp_school_change_requests r ON r.id=d.request_id WHERE d.id=$1 AND ($2 OR d.owner_id=$3)")
            .bind(id).bind(request.is_some()).bind(actor.id).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        if row.get::<String, _>("lifecycle_state") != "active" {
            return Err(Error::NotFound);
        }
        let request_id: Option<Uuid> = row.get("request_id");
        if let Some(request) = request {
            require(request_id == Some(request), "材料不属于本申请")?;
        }
        let now = chrono::Utc::now();
        let request_status: Option<String> = row.get("request_status");
        let due: Option<chrono::DateTime<chrono::Utc>> = row.get("review_due_at");
        let closed: Option<chrono::DateTime<chrono::Utc>> = row.get("closed_at");
        let effective_closed = closed.or_else(|| {
            if request_status.as_deref() == Some("pending") {
                due.filter(|due| *due <= now)
            } else {
                None
            }
        });
        let terminal_expired = effective_closed.is_some_and(|closed| {
            let retention: i64 = row.get("document_retention_seconds");
            closed + chrono::Duration::seconds(retention) <= now
        });
        let available = row.get::<String, _>("state") == "ready"
            && request_status.as_deref() != Some("approved")
            && !terminal_expired
            && row
                .get::<Option<chrono::DateTime<chrono::Utc>>, _>("expires_at")
                .is_none_or(|expiry| expiry > now)
            && row
                .get::<Option<chrono::DateTime<chrono::Utc>>, _>("purge_after")
                .is_none_or(|expiry| expiry > now);
        if !available {
            return Err(Error::Policy("school_change_document_unavailable"));
        }
        let store: Uuid = row.get("store_id");
        require(store == self.settings.files.store_id, "证件存储卷不匹配")?;
        let metadata = (request_id, store, row.get("size_bytes"), row.get("sha256"));
        if let Some(expected) = expected {
            if expected != &metadata {
                return Err(Error::NotFound);
            }
            let retention: Option<i64> = row.get("audit_retention_seconds");
            event(
                &mut tx,
                request_id,
                Some(id),
                Some(actor.id),
                "document_read",
                if actor.is_admin_browser() {
                    "platform"
                } else {
                    "owner"
                },
                retention.unwrap_or(self.settings.policy.audit_retention_seconds),
            )
            .await?;
        }
        tx.commit().await?;
        Ok(metadata)
    }
}
