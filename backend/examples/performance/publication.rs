use super::Failure;
use linjian_api::{business, community::domain::review, content_publication::domain};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

pub async fn approve_batch(pool: &PgPool, start: u32, end: u32) -> Result<(), Failure> {
    let posts: Vec<Value> = sqlx::query_scalar("SELECT linjian_post_document(p) FROM generate_series($1,$2) seq JOIN posts p ON p.id=md5('linjian-perf-post-'||seq)::uuid WHERE seq%20<>0")
        .bind(start as i32).bind(end as i32).fetch_all(pool).await?;
    let policy = serde_json::to_value(domain::Policy::from_env()?)?;
    let mut approvals = Vec::with_capacity(posts.len());
    for post in posts {
        let preview = domain::preview(&post)?;
        approvals.push(json!({
            "post_id": post["id"], "school_id": post["school_id"], "author_id": post["author_id"],
            "event_id": Uuid::new_v4(), "snapshot_id": Uuid::new_v4(),
            "review_digest": review::digest(&post)?, "title": post["title"], "content": post["content"],
            "tags": post["tags"], "content_digest": business::hash(&json!([post["title"],post["content"],post["images"],post["tags"]]).to_string()),
            "summary": preview.summary, "preview_digest": preview.preview_digest,
        }));
    }
    let values = Value::Array(approvals);
    let mut transaction = pool.begin().await?;
    sqlx::query("INSERT INTO moderation_events(id,school_id,actor_id,object_id,object_kind,decision,reason,decision_source,content_revision,review_digest) SELECT event_id,school_id,md5('linjian-perf-moderator')::uuid,post_id,'post','approved','性能基线人工审核','human',1,review_digest FROM jsonb_to_recordset($1) AS v(event_id uuid,school_id uuid,post_id uuid,review_digest text)")
        .bind(&values).execute(&mut *transaction).await?;
    sqlx::query("INSERT INTO forum_publication_snapshots(id,school_id,post_id,author_id,content_revision,approved_post_revision,moderation_event_id,moderator_id,title,content,images,tags,content_digest,summary,summary_algorithm,preview_digest,link_policy,decision_source) SELECT snapshot_id,school_id,post_id,author_id,1,2,event_id,md5('linjian-perf-moderator')::uuid,title,content,'[]'::jsonb,tags,content_digest,summary,'plain-v1',preview_digest,$2,'human' FROM jsonb_to_recordset($1) AS v(snapshot_id uuid,school_id uuid,post_id uuid,author_id uuid,event_id uuid,title text,content text,tags jsonb,content_digest text,summary text,preview_digest text)")
        .bind(&values).bind(&policy).execute(&mut *transaction).await?;
    sqlx::query("UPDATE posts p SET audit_status='approved',approved_snapshot_id=v.snapshot_id,revision=2 FROM jsonb_to_recordset($1) AS v(post_id uuid,snapshot_id uuid) WHERE p.id=v.post_id")
        .bind(&values).execute(&mut *transaction).await?;
    transaction.commit().await?;
    Ok(())
}
