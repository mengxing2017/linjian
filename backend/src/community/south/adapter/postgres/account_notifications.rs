use super::*;
use crate::community::domain::account_notifications::{
    AccountNotificationQuery, AccountNotificationSummary, SchoolChangeResult,
};
use sqlx::{Postgres, Transaction};

async fn record_school_change_result(
    tx: &mut Transaction<'_, Postgres>,
    account: Uuid,
    result: SchoolChangeResult,
) -> Result<()> {
    require(
        result.version == 1
            && matches!(
                result.status.as_str(),
                "approved" | "rejected" | "invalidated"
            ),
        "换校结果无效",
    )?;
    let reason = match result.reason_code.as_str() {
        "review_timeout"
        | "review_rejected"
        | "verified_target_school"
        | "school_changed"
        | "account_closed"
        | "binding_or_account_changed" => result.reason_code.clone(),
        _ => "application_processed".into(),
    };
    let result = SchoolChangeResult {
        reason_code: reason,
        ..result
    };
    sqlx::query("INSERT INTO notifications(id,account_id,scope,kind,object_id,created_at,payload) VALUES($1,$2,'account','school_change_result',$3,$4,$5) ON CONFLICT DO NOTHING")
        .bind(Uuid::now_v7()).bind(account).bind(result.request_id).bind(result.closed_at).bind(serde_json::to_value(&result).map_err(|_| Error::Unavailable)?).execute(&mut **tx).await?;
    Ok(())
}

// Mutations fence identity changes; readers use a coherent MVCC snapshot.
async fn account_scope(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    write: bool,
) -> Result<Option<Uuid>> {
    if actor.is_admin_browser() {
        return Err(Error::Forbidden);
    }
    let (school, status, _) = if write {
        crate::miniapp_users::south::adapter::postgres::lock_user(tx, actor.id).await?
    } else {
        crate::miniapp_users::south::adapter::postgres::read_user(tx, actor.id).await?
    };
    if status != "normal" {
        return Err(Error::MiniappBanned);
    }
    crate::miniapp_users::south::adapter::postgres::guard_session(tx, actor).await?;
    Ok(school)
}
fn visibility() -> String {
    format!(
        "n.account_id=$2 AND ((n.scope='account' AND n.kind IN ('school_change_result','verification_result') AND n.deleted_at IS NULL) OR (n.scope='school' AND ({}) AND EXISTS(SELECT 1 FROM schools s JOIN school_memberships m ON m.school_id=s.id WHERE s.id=$1 AND s.active AND m.account_id=$2 AND m.role<>'revoked')))",
        include_str!("notification_visibility.sql")
    )
}
impl crate::community::south::port::AccountNotificationStore for Repository {
    async fn read_all_account_notifications(&self, actor: &Actor) -> Result<()> {
        let mut tx = self.0.begin().await?;
        let school = account_scope(&mut tx, actor, true).await?;
        let sql = format!(
            "UPDATE notifications n SET read_at=now() WHERE n.read_at IS NULL AND ({})",
            visibility()
        );
        sqlx::query(sqlx::AssertSqlSafe(sql))
            .bind(school)
            .bind(actor.id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
    async fn account_notifications(
        &self,
        actor: &Actor,
        query: AccountNotificationQuery,
    ) -> Result<Vec<Value>> {
        let (limit, offset) = query.page()?.fetch_bounds()?;
        let filter = query.filter()?;
        let mut tx = self.0.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .execute(&mut *tx)
            .await?;
        let school = account_scope(&mut tx, actor, false).await?;
        let sql = format!(
            "SELECT (to_jsonb(n)-'deleted_at')||jsonb_build_object('target_post_id',({}), 'target_comment_id',CASE WHEN n.kind='comment' AND EXISTS(SELECT 1 FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id JOIN accounts author ON author.id=c.author_id WHERE c.id=n.object_id AND c.school_id=n.school_id AND NOT c.deleted AND c.visibility='visible' AND c.audit_status='approved' AND author.lifecycle_state='active' AND linjian_post_public(p)) THEN n.object_id ELSE NULL END)
             || CASE WHEN n.scope='school' AND n.kind='follow' THEN jsonb_build_object('follow_actor', (
                 SELECT jsonb_build_object('id', follower.account_id, 'nickname', follower.nickname)
                 FROM miniapp_users follower
                 WHERE follower.account_id=n.object_id AND btrim(follower.nickname)<>''
                   AND linjian_community_user(n.school_id,$2)
                   AND linjian_community_user(n.school_id,follower.account_id)
             )) ELSE '{{}}'::jsonb END
             FROM notifications n WHERE ({}) AND (n.kind<>'verification_result' OR $7 OR $5='verification_result') AND ($5::text IS NULL OR n.kind=$5 OR ($5='system' AND n.kind IN ('moderation','school_change_result','verification_result'))) ORDER BY n.created_at DESC,n.id DESC LIMIT $3 OFFSET $4",
            include_str!("notification_target.sql"),
            visibility()
        );
        let rows = sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
            .bind(school)
            .bind(actor.id)
            .bind(limit)
            .bind(offset)
            .bind(filter)
            .bind(false)
            .bind(query.verification_results)
            .fetch_all(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(rows)
    }
    async fn account_notification_summary(
        &self,
        actor: &Actor,
    ) -> Result<AccountNotificationSummary> {
        let started = std::time::Instant::now();
        let mut tx = self.0.begin().await?;
        let acquired = started.elapsed();
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .execute(&mut *tx)
            .await?;
        let school = account_scope(&mut tx, actor, false).await?;
        let guarded = started.elapsed();
        let row = sqlx::query(include_str!("account_notification_summary.sql"))
            .bind(school)
            .bind(actor.id)
            .fetch_one(&mut *tx)
            .await?;
        let aggregated = started.elapsed();
        let summary = AccountNotificationSummary {
            id: actor.id,
            unread_count: row.get("total"),
            comment: row.get("comment"),
            like: row.get("likes"),
            follow: row.get("follow"),
            system: row.get("system"),
        };
        tx.commit().await?;
        tracing::debug!(
            db_acquire_ms = acquired.as_secs_f64() * 1000.0,
            identity_guard_ms = (guarded - acquired).as_secs_f64() * 1000.0,
            aggregate_ms = (aggregated - guarded).as_secs_f64() * 1000.0,
            elapsed_ms = started.elapsed().as_secs_f64() * 1000.0,
            "account notification summary completed"
        );
        Ok(summary)
    }
    async fn read_account_notification(&self, actor: &Actor, id: Uuid) -> Result<()> {
        let mut tx = self.0.begin().await?;
        let school = account_scope(&mut tx, actor, true).await?;
        let sql = format!(
            "UPDATE notifications n SET read_at=coalesce(n.read_at,now()) WHERE ({}) AND n.id=$3",
            visibility()
        );
        let affected = sqlx::query(sqlx::AssertSqlSafe(sql))
            .bind(school)
            .bind(actor.id)
            .bind(id)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        if affected == 0 {
            return Err(Error::NotFound);
        }
        tx.commit().await?;
        Ok(())
    }

    async fn delete_account_notification(&self, actor: &Actor, id: Uuid) -> Result<()> {
        let mut tx = self.0.begin().await?;
        let school = account_scope(&mut tx, actor, true).await?;
        let sql = format!(
            "UPDATE notifications n SET deleted_at=now() WHERE ({}) AND n.id=$3",
            visibility()
        );
        sqlx::query(sqlx::AssertSqlSafe(sql))
            .bind(school)
            .bind(actor.id)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}

impl crate::community::south::port::SchoolChangeResultWriter for Transaction<'_, Postgres> {
    async fn record_result(&mut self, account: Uuid, result: SchoolChangeResult) -> Result<()> {
        record_school_change_result(self, account, result).await
    }
}
