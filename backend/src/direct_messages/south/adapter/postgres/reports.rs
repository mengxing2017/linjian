use super::*;

use super::conversations::conversation;

async fn review_evidence(
    tx: &mut Tx<'_>,
    actor: &Actor,
    id: Uuid,
    resolution: Option<String>,
) -> Result<Value> {
    let evidence:Option<Value>=sqlx::query_scalar("SELECT to_jsonb(r) FROM dm_reports r WHERE id=$1 AND reporter_id<>$2 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(evidence) e WHERE e->>'operator_account_id'=$2::text) FOR UPDATE")
                .bind(id).bind(actor.id).fetch_optional(&mut **tx).await?;
    let mut evidence = evidence.ok_or(Error::NotFound)?;
    if let Some(resolution) = resolution {
        let resolution = text(&resolution, 1, 1000)?;
        sqlx::query("UPDATE dm_reports SET status='closed',closed_at=coalesce(closed_at,now()),resolution=$2 WHERE id=$1").bind(id).bind(resolution).execute(&mut **tx).await?;
        audit(tx, actor, "dm.report.resolve", id, json!({})).await?;
        evidence = json!({"id":id,"status":"closed"});
    } else {
        audit(tx, actor, "dm.report.evidence", id, json!({})).await?;
    }
    Ok(evidence)
}

impl ReportsStore for Repository {
    async fn reports(&self, actor: &Actor, command: ReportsCommand) -> Result<Value> {
        let mut tx = self.0.begin().await?;
        let filing = matches!(command, ReportsCommand::Report(_));
        let enabled = if filing {
            enabled(&mut tx, true).await?
        } else {
            true
        };
        lock_accounts(&mut tx, vec![actor.id]).await?;
        if filing {
            miniapp(&mut tx, actor).await?;
            if !enabled {
                return Err(Error::DirectMessage("direct_messages_disabled"));
            }
        } else {
            platform(&mut tx, actor, Some(true)).await?;
        }
        let result = match command {
            ReportsCommand::Report(input) => {
                let reason = text(&input.reason, 1, 500)?;
                let selected:Option<(Uuid,i64,Uuid)>=sqlx::query_as("SELECT conversation_id,seq,sender_principal_id FROM dm_messages WHERE id=$1 AND text IS NOT NULL").bind(input.message_id).fetch_optional(&mut *tx).await?;
                let (id, seq, sender) = selected.ok_or(Error::NotFound)?;
                if sender == actor.id {
                    return Err(Error::NotFound);
                }
                conversation(&mut tx, actor, id, false).await?;
                let count:i64=sqlx::query_scalar("SELECT count(*) FROM dm_reports WHERE reporter_id=$1 AND created_at>now()-interval '1 day'").bind(actor.id).fetch_one(&mut *tx).await?;
                if count >= 20 {
                    return Err(Error::DirectMessage("message_rate_limited"));
                }
                let evidence:Value=sqlx::query_scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'seq',seq,'sender_principal_id',sender_principal_id,'text',text,'operator_account_id',operator_account_id,'created_at',created_at) ORDER BY seq),'[]'::jsonb) FROM dm_messages WHERE conversation_id=$1 AND seq BETWEEN $2-2 AND $2+2 AND text IS NOT NULL").bind(id).bind(seq).fetch_one(&mut *tx).await?;
                let (report,status):(Uuid,String)=sqlx::query_as("INSERT INTO dm_reports(id,reporter_id,conversation_id,message_id,reason,evidence) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(reporter_id,message_id) DO UPDATE SET reporter_id=excluded.reporter_id RETURNING id,status").bind(Uuid::now_v7()).bind(actor.id).bind(id).bind(input.message_id).bind(reason).bind(evidence).fetch_one(&mut *tx).await?;
                audit(
                    &mut tx,
                    actor,
                    "dm.report",
                    report,
                    json!({"message_id":input.message_id}),
                )
                .await?;
                json!({"id":report,"status":status})
            }
            ReportsCommand::Reports => {
                let items:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',r.id,'reason',r.reason,'status',r.status,'created_at',r.created_at) FROM dm_reports r WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.evidence) e WHERE e->>'operator_account_id'=$1::text) ORDER BY created_at DESC LIMIT 100").bind(actor.id).fetch_all(&mut *tx).await?;
                json!({"items":items})
            }
            ReportsCommand::Evidence(id) => review_evidence(&mut tx, actor, id, None).await?,
            ReportsCommand::Resolve(id, resolution) => {
                review_evidence(&mut tx, actor, id, Some(resolution)).await?
            }
        };
        tx.commit().await?;
        Ok(result)
    }
}
