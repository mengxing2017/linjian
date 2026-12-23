use super::*;

impl OutboxStore for Repository {
    async fn ready_to_send(&self, delivery: &Delivery) -> SourceResult<bool> {
        Self::ready_to_send(self, delivery).await
    }
    async fn prepare(&self) -> SourceResult<bool> {
        let mut tx = self.0.begin().await?;
        // No post locks: content triggers may already own a post row when requesting the school lock.
        let school:Option<Uuid>=sqlx::query_scalar("SELECT s.id FROM schools s JOIN school_source_bindings b ON b.school_id=s.id JOIN source_active_configuration ac ON ac.connection_id=b.connection_id WHERE b.active AND s.active AND EXISTS(SELECT 1 FROM forum_outbox o WHERE o.school_id=s.id AND o.delivery_state IN ('waiting_binding','waiting_configuration')) ORDER BY s.id FOR UPDATE OF s SKIP LOCKED LIMIT 1").fetch_optional(&mut *tx).await?;
        if let Some(school) = school {
            let row=sqlx::query("SELECT o.id,b.connection_version,b.route_id,bv.id AS binding_version FROM forum_outbox o JOIN school_source_bindings b ON b.school_id=o.school_id JOIN school_source_binding_versions bv ON bv.binding_id=b.id AND bv.revision=b.revision WHERE o.school_id=$1 AND o.delivery_state IN ('waiting_binding','waiting_configuration') ORDER BY o.sequence,o.created_at,o.id FOR UPDATE OF o SKIP LOCKED LIMIT 1").bind(school).fetch_optional(&mut *tx).await?;
            if let Some(row) = row {
                sqlx::query("SELECT forum_bind_prepared_source($1,$2,$3,$4)")
                    .bind(row.get::<Uuid, _>("id"))
                    .bind(row.get::<Uuid, _>("connection_version"))
                    .bind(row.get::<Uuid, _>("binding_version"))
                    .bind(row.get::<String, _>("route_id"))
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
                return Ok(true);
            }
        }
        tx.commit().await?;
        Ok(false)
    }
    async fn claim(&self) -> SourceResult<Option<Delivery>> {
        sqlx::query("UPDATE forum_outbox o SET delivery_state='blocked',blocked_reason='account_privacy_review',last_error='account_privacy_review' FROM posts p JOIN accounts a ON a.id=p.author_id WHERE o.post_id=p.id AND a.lifecycle_state<>'active' AND o.delivery_state NOT IN ('accepted','cancelled','blocked') AND (o.lease_until IS NULL OR o.lease_until<now())").execute(&self.0).await?;
        // Frozen links cannot be refreshed by replaying or mutating an original event.
        sqlx::query("UPDATE forum_outbox o SET delivery_state='blocked',blocked_reason='link_expired_before_delivery',last_error='link_expired_before_delivery' FROM forum_publication_preparations p JOIN miniapp_link_assets a ON a.id=p.link_asset_id WHERE p.event_id=o.id AND o.attempts=0 AND o.receipt_id IS NULL AND o.lease_token IS NULL AND o.delivery_state IN ('ready','retry_wait') AND a.expires_at IS NOT NULL AND a.expires_at<=now()+make_interval(secs=>(p.resolved_policy->>'min_remaining')::integer)").execute(&self.0).await?;
        let mut tx = self.0.begin().await?;
        // Lock the school before the event so pause/configuration and claiming have a defined commit order.
        let school:Option<Uuid>=sqlx::query_scalar("SELECT s.id FROM schools s JOIN LATERAL (SELECT min(o.next_attempt_at) AS due FROM forum_outbox o JOIN posts ON posts.id=o.post_id AND posts.school_id=o.school_id LEFT JOIN school_source_bindings b ON b.school_id=o.school_id WHERE o.school_id=s.id AND forum_publication_is_current(o.id) AND (posts.created_via<>'seed' OR linjian_post_public_at(posts,statement_timestamp())) AND o.schema_version=2 AND o.request_body IS NOT NULL AND o.blocked_reason IS NULL AND o.next_attempt_at<=now() AND (o.delivery_state IN ('ready','retry_wait') OR (o.delivery_state='in_flight' AND o.lease_until<now())) AND (o.attempts>0 OR (s.active AND coalesce(b.active,false)))) candidate ON candidate.due IS NOT NULL ORDER BY candidate.due,s.id FOR UPDATE OF s SKIP LOCKED LIMIT 1").fetch_optional(&mut *tx).await?;
        let Some(school) = school else {
            return Ok(None);
        };
        let row=sqlx::query("SELECT o.*,v.origin,v.key_id FROM forum_outbox o JOIN source_connection_versions v ON v.id=o.connection_version JOIN posts ON posts.id=o.post_id AND posts.school_id=o.school_id LEFT JOIN school_source_bindings b ON b.school_id=o.school_id WHERE o.school_id=$1 AND forum_publication_is_current(o.id) AND (posts.created_via<>'seed' OR linjian_post_public_at(posts,statement_timestamp())) AND o.schema_version=2 AND o.request_body IS NOT NULL AND o.blocked_reason IS NULL AND o.next_attempt_at<=now() AND (o.delivery_state IN ('ready','retry_wait') OR (o.delivery_state='in_flight' AND o.lease_until<now())) AND (o.attempts>0 OR ((SELECT active FROM schools WHERE id=$1) AND coalesce(b.active,false))) ORDER BY o.next_attempt_at,o.created_at,o.id FOR UPDATE OF o SKIP LOCKED LIMIT 1").bind(school).fetch_optional(&mut *tx).await?;
        let Some(row) = row else { return Ok(None) };
        let id: Uuid = row.get("id");
        let private:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.id=$1 AND a.lifecycle_state<>'active')").bind(row.get::<Uuid,_>("post_id")).fetch_one(&mut *tx).await?;
        if private {
            sqlx::query("UPDATE forum_outbox SET delivery_state='blocked',blocked_reason='account_privacy_review',last_error='account_privacy_review',lease_token=NULL,lease_until=NULL WHERE id=$1").bind(id).execute(&mut *tx).await?;
            tx.commit().await?;
            return Ok(None);
        }
        let token = Uuid::new_v4();
        sqlx::query("UPDATE forum_outbox SET lease_token=$2,lease_until=now()+interval '30 seconds',delivery_state='in_flight',attempts=attempts+1 WHERE id=$1").bind(id).bind(token).execute(&mut *tx).await?;
        let delivery = Delivery {
            id,
            token,
            origin: row.get("origin"),
            key_id: row.get("key_id"),
            body: row
                .get::<Option<String>, _>("request_body")
                .ok_or(Fault("invalid_request"))?,
            body_sha256: row
                .get::<Option<String>, _>("body_sha256")
                .ok_or(Fault("invalid_request"))?,
            receipt_id: row
                .get::<Option<String>, _>("receipt_id")
                .map(|r| r.parse())
                .transpose()
                .map_err(|_| Fault("protocol_error"))?,
            attempts: row.get::<i32, _>("attempts") + 1,
            auth_failures: row.get("auth_failure_count"),
        };
        tx.commit().await?;
        Ok(Some(delivery))
    }
    async fn finish(&self, d: &Delivery, result: DeliveryResult) -> SourceResult<()> {
        let mut tx = self.0.begin().await?;
        sqlx::query("SELECT s.id FROM schools s JOIN forum_outbox o ON o.school_id=s.id WHERE o.id=$1 FOR UPDATE OF s").bind(d.id).fetch_one(&mut *tx).await?;
        match result {
            Ok(receipt) => {
                sqlx::query("UPDATE forum_outbox SET receipt_id=$3,receipt_status='received',receipt_summary=$4,last_error=NULL,blocked_reason=NULL,auth_failure_count=0,accepted_at=coalesce(accepted_at,now()),lease_token=NULL,lease_until=NULL,delivery_state='accepted' WHERE id=$1 AND lease_token=$2 AND lease_until>now()")
                    .bind(d.id).bind(d.token).bind(receipt.id.to_string()).bind(receipt.summary).execute(&mut *tx).await?;
            }
            Err((fault, retry_after)) => {
                let code = fault.0;
                let retry = retryable(code, d.auth_failures);
                let delay = (retry_seconds(d.attempts - 1).max(retry_after)
                    + (Uuid::new_v4().as_u128() % 5) as i64)
                    .min(3600);
                sqlx::query("UPDATE forum_outbox SET last_error=$3,blocked_reason=$4,blocked_at=CASE WHEN $4::text IS NULL THEN NULL ELSE now() END,next_attempt_at=now()+make_interval(secs=>$5),auth_failure_count=$6,lease_token=NULL,lease_until=NULL,delivery_state=CASE WHEN $4::text IS NULL THEN 'retry_wait' ELSE 'blocked' END WHERE id=$1 AND lease_token=$2 AND lease_until>now() AND delivery_state='in_flight'").bind(d.id).bind(d.token).bind(code).bind(if retry {None}else{Some(code)}).bind(delay as f64).bind(if matches!(code,"timestamp_expired"|"replay_detected"){d.auth_failures+1}else{0}).execute(&mut *tx).await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }
}

impl Repository {
    /// Recheck a claimed event immediately before network I/O without retaining locks.
    pub async fn ready_to_send(&self, delivery: &Delivery) -> SourceResult<bool> {
        Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM forum_outbox o JOIN posts ON posts.id=o.post_id AND posts.school_id=o.school_id WHERE o.id=$1 AND o.lease_token=$2 AND o.lease_until>now() AND o.delivery_state='in_flight' AND forum_publication_is_current(o.id) AND (posts.created_via<>'seed' OR linjian_post_public_at(posts,statement_timestamp())))")
            .bind(delivery.id).bind(delivery.token).fetch_one(&self.0).await?)
    }
}
