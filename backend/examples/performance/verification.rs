use super::Failure;
use futures_util::TryStreamExt;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::{
    collections::{HashMap, HashSet},
    io::{BufRead, BufReader},
    path::Path,
};
use uuid::Uuid;

pub async fn sample(pool: &PgPool) -> Result<Value, Failure> {
    Ok(sqlx::query_scalar("SELECT jsonb_build_object('activity',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM (SELECT state,wait_event_type,wait_event,count(*) FROM pg_stat_activity WHERE datname=current_database() GROUP BY state,wait_event_type,wait_event) t),'stats',(SELECT to_jsonb(d)-'datid'-'datname'-'stats_reset' FROM pg_stat_database d WHERE datname=current_database()),'ungranted_locks',(SELECT count(*) FROM pg_locks WHERE NOT granted),'oldest_transaction_seconds',(SELECT coalesce(max(extract(epoch FROM now()-xact_start)),0) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()))")
        .fetch_one(pool).await?)
}

pub async fn inspect(pool: &PgPool, plans: bool) -> Result<Value, Failure> {
    let mut result: Value = sqlx::query_scalar("SELECT jsonb_build_object('database_name',current_database(),'database_bytes',pg_database_size(current_database()),'posts',(SELECT count(*) FROM posts),'comments',(SELECT count(*) FROM comments),'users',(SELECT count(*) FROM linjian_perf_accounts),'outbox',(SELECT count(*) FROM forum_outbox),'activity',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM (SELECT state,wait_event_type,wait_event,count(*) FROM pg_stat_activity WHERE datname=current_database() GROUP BY state,wait_event_type,wait_event) t),'database_stats',(SELECT to_jsonb(d)-'datid'-'datname'-'stats_reset' FROM pg_stat_database d WHERE datname=current_database()),'locks',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM (SELECT locktype,mode,granted,count(*) FROM pg_locks GROUP BY locktype,mode,granted) t))")
        .fetch_one(pool).await?;
    if plans {
        let (account, school): (Uuid, Uuid) = sqlx::query_as(
            "SELECT account_id,school_id FROM linjian_perf_accounts ORDER BY sequence LIMIT 1",
        )
        .fetch_one(pool)
        .await?;
        let query = format!(
            "EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) {}",
            include_str!("../../src/community/south/adapter/postgres/post_list.sql")
        );
        let plan: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(query))
            .bind(school)
            .bind(false)
            .bind(account)
            .bind(None::<String>)
            .bind(false)
            .bind("%%")
            .bind(21_i64)
            .bind(0_i64)
            .bind(None::<String>)
            .bind(None::<String>)
            .fetch_one(pool)
            .await?;
        result["post_list_plan"] = plan;
    }
    Ok(result)
}

pub async fn verify(pool: &PgPool, ledger: &Path, run_id: &str) -> Result<Value, Failure> {
    if run_id.is_empty()
        || !run_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err("invalid run_id".into());
    }
    let mut entries = HashMap::new();
    for line in BufReader::new(std::fs::File::open(ledger)?).lines() {
        let row: Value = serde_json::from_str(&line?)?;
        let marker = row["marker"]
            .as_str()
            .ok_or("ledger marker missing")?
            .to_owned();
        if !marker.starts_with(&format!("linjian-perf:{run_id}:"))
            || entries.insert(marker, row).is_some()
        {
            return Err("ledger has foreign or duplicate markers".into());
        }
    }
    let mut rows = sqlx::query_as::<_, (Uuid, Uuid, Uuid, String, String)>("SELECT id,school_id,author_id,content,'post'::text FROM posts WHERE content LIKE $1 UNION ALL SELECT id,school_id,author_id,content,'comment'::text FROM comments WHERE content LIKE $1")
        .bind(format!("linjian-perf:{run_id}:%")).fetch(pool);
    let mut seen = HashSet::new();
    let mut mismatches = 0;
    let mut committed_without_success = 0;
    let mut committed_rows = 0;
    while let Some((id, school, author, content, kind)) = rows.try_next().await? {
        committed_rows += 1;
        let marker = content.lines().next().unwrap_or_default();
        let Some(entry) = entries.get(marker) else {
            mismatches += 1;
            continue;
        };
        if !seen.insert(marker.to_owned())
            || entry["school"] != school.to_string()
            || entry["actor"] != author.to_string()
            || entry["kind"] != kind
            || entry["digest"] != format!("{:x}", Sha256::digest(content.as_bytes()))
            || (entry["ok"] == true && entry["id"] != id.to_string())
        {
            mismatches += 1;
        }
        if entry["ok"] != true {
            committed_without_success += 1;
        }
    }
    let missing_success = entries
        .iter()
        .filter(|(marker, row)| row["ok"] == true && !seen.contains(*marker))
        .count();
    let success_count = entries.values().filter(|row| row["ok"] == true).count();
    let images = super::images::verify(pool, &entries).await?;
    Ok(json!({
        "attempted_writes": entries.len(), "successful_responses": success_count,
        "committed_rows": committed_rows, "committed_without_success_response": committed_without_success,
        "missing_successful_writes": missing_success, "content_or_ownership_mismatches": mismatches,
        "integrity_passed": mismatches == 0 && missing_success == 0 && images["integrity_passed"] == true,
        "images": images,
        "source_atomicity": "NOT_VERIFIED: fixture has no source binding and uses manual moderation",
    }))
}
