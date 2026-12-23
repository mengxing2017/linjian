use super::*;

const FEEDBACK_VIEW: &str = "SELECT (to_jsonb(c)-'submitted_ip'-'submission_key')||jsonb_build_object('submitted_ip',host(c.submitted_ip),'reporter_name',coalesce(nullif(u.nickname,''),nullif(a.display_name,''),'未知用户'),'school_name',s.name) FROM cases c JOIN schools s ON s.id=c.school_id LEFT JOIN accounts a ON a.id=c.account_id LEFT JOIN miniapp_users u ON u.account_id=c.account_id";
async fn feedback_get(tx: &mut Transaction<'_, Postgres>, s: Uuid, id: Uuid) -> Result<Value> {
    let mut v:Value=sqlx::query_scalar(sqlx::AssertSqlSafe(format!("{FEEDBACK_VIEW} WHERE c.school_id=$1 AND c.id=$2 AND c.kind='feedback' AND c.deleted_at IS NULL"))).bind(s).bind(id).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    if let Some(images) = v["images"].as_array_mut() {
        for image in images {
            if let Some(media) = image
                .as_str()
                .and_then(|u| u.rsplit('/').next())
                .and_then(|u| u.parse::<Uuid>().ok())
            {
                *image = json!(format!("/api/v1/schools/{s}/feedback/{id}/images/{media}"));
            }
        }
    }
    Ok(v)
}

impl FeedbackStore for Repository {
    async fn run_feedback(&self, a: &Actor, s: Option<Uuid>, c: FeedbackCommand) -> Result<Value> {
        let mut tx = if matches!(c, FeedbackCommand::List(_) | FeedbackCommand::Get(_)) {
            read_transaction(&self.0).await?
        } else {
            crate::media::south::adapter::lifecycle::begin(&self.0).await?
        };
        let result = match c {
            FeedbackCommand::List(q) => {
                auth_read(&mut tx, a, s, "operation.feedback.read").await?;
                let s = school(s)?;
                let (limit, offset) = q.page().fetch_bounds()?;
                let ids:Vec<Uuid>=sqlx::query_scalar("SELECT c.id FROM cases c LEFT JOIN accounts a ON a.id=c.account_id LEFT JOIN miniapp_users u ON u.account_id=c.account_id WHERE c.school_id=$1 AND c.kind='feedback' AND c.deleted_at IS NULL AND c.content ILIKE '%'||$2||'%' AND c.contact ILIKE '%'||$3||'%' AND ($4='' OR c.feedback_type=$4) AND ($5='' OR c.state=$5) AND (coalesce(u.nickname,a.display_name,'') ILIKE '%'||$6||'%' OR c.account_id::text=$6) AND ($7::timestamptz IS NULL OR c.created_at>=$7) AND ($8::timestamptz IS NULL OR c.created_at<$8) ORDER BY c.created_at DESC,c.id DESC LIMIT $9 OFFSET $10").bind(s).bind(needle(q.search.as_deref())).bind(needle(q.contact.as_deref())).bind(q.feedback_type.unwrap_or_default()).bind(q.status.unwrap_or_default()).bind(needle(q.user.as_deref())).bind(q.starts_at).bind(q.ends_at).bind(limit).bind(offset).fetch_all(&mut *tx).await?;
                let mut rows = Vec::new();
                for id in ids {
                    rows.push(feedback_get(&mut tx, s, id).await?);
                }
                json!(rows)
            }
            FeedbackCommand::Get(id) => {
                auth_read(&mut tx, a, s, "operation.feedback.read").await?;
                feedback_get(&mut tx, school(s)?, id).await?
            }
            FeedbackCommand::Delete { id, revision } => {
                auth(&mut tx, a, s, "operation.feedback.delete").await?;
                let n=sqlx::query("UPDATE cases SET deleted_at=now(),deleted_by=$4,updated_at=now(),revision=revision+1 WHERE school_id=$1 AND id=$2 AND kind='feedback' AND revision=$3 AND deleted_at IS NULL").bind(school(s)?).bind(id).bind(revision).bind(a.id).execute(&mut *tx).await?.rows_affected();
                if n != 1 {
                    return Err(Error::Conflict);
                }
                audit(
                    &mut tx,
                    a,
                    s,
                    "case.feedback.delete",
                    id,
                    json!({"revision":revision}),
                )
                .await?;
                Value::Null
            }
            FeedbackCommand::Submit { input: v, ip } => {
                auth(&mut tx, a, s, "member").await?;
                let s = school(s)?;
                // Per-account transaction lock makes retries deterministic, including mismatching payloads.
                sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,73120))")
                    .bind(a.id.to_string())
                    .execute(&mut *tx)
                    .await?;
                let prior:Option<Value>=sqlx::query_scalar("SELECT to_jsonb(c) FROM cases c WHERE account_id=$1 AND school_id=$2 AND submission_key=$3").bind(a.id).bind(s).bind(v.submission_key).fetch_optional(&mut *tx).await?;
                if let Some(p) = prior {
                    require(
                        p["content"] == v.content
                            && p["contact"] == v.contact
                            && p["feedback_type"] == v.feedback_type
                            && p["images"] == json!(v.images),
                        "提交标识已用于其他反馈",
                    )?;
                    require(p["deleted_at"].is_null(), "反馈已删除")?;
                    json!({"id":p["id"],"submitted":true})
                } else {
                    let count:i64=sqlx::query_scalar("SELECT count(*) FROM cases WHERE account_id=$1 AND created_at>now()-interval '1 minute'").bind(a.id).fetch_one(&mut *tx).await?;
                    require(count < 10, "提交过于频繁，请稍后再试")?;
                    for image in &v.images {
                        let prefix = format!("/api/v1/schools/{s}/media/");
                        let id = image
                            .strip_prefix(&prefix)
                            .and_then(|i| i.parse::<Uuid>().ok())
                            .ok_or_else(|| Error::Invalid("图片必须来自本校上传".into()))?;
                        sqlx::query("SELECT id FROM media_assets WHERE id=$1 AND school_id=$2 AND owner_id=$3 AND EXISTS(SELECT 1 FROM file_assets f WHERE f.id=media_assets.id AND f.purpose='feedback_evidence' AND f.state='ready') FOR UPDATE").bind(id).bind(s).bind(a.id).fetch_optional(&mut *tx).await?.ok_or(Error::Forbidden)?;
                    }
                    let id = Uuid::now_v7();
                    sqlx::query("INSERT INTO cases(id,school_id,account_id,kind,feedback_type,content,contact,images,submission_key,submitted_ip) VALUES($1,$2,$3,'feedback',$4,$5,$6,$7,$8,$9::text::inet)").bind(id).bind(s).bind(a.id).bind(v.feedback_type).bind(v.content).bind(v.contact).bind(json!(v.images)).bind(v.submission_key).bind(ip).execute(&mut *tx).await?;
                    json!({"id":id,"submitted":true})
                }
            }
        };
        tx.commit().await?;
        Ok(result)
    }
    async fn feedback_image(
        &self,
        actor: &Actor,
        school: Uuid,
        case: Uuid,
        media: Uuid,
    ) -> Result<Media> {
        self.download(actor, school, MediaRequest::Feedback { case, media })
            .await
    }
}
