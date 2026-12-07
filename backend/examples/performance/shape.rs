use super::Failure;
use serde_json::Value;
use sqlx::PgPool;

pub async fn history(pool: &PgPool, posts: u32) -> Result<(), Failure> {
    sqlx::query("INSERT INTO follows(school_id,follower_id,target_id) SELECT school_id,account_id,target FROM (SELECT school_id,account_id,coalesce(lead(account_id) OVER (PARTITION BY school_id ORDER BY sequence),first_value(account_id) OVER (PARTITION BY school_id ORDER BY sequence)) AS target,sequence FROM linjian_perf_accounts) pairs WHERE target<>account_id AND sequence%5<>0")
        .execute(pool).await?;
    for start in (1..=posts).step_by(5000) {
        sqlx::query("INSERT INTO post_reactions(school_id,post_id,account_id,kind) SELECT post.school_id,post.id,post.author_id,CASE WHEN seq%3=0 THEN 'collect' ELSE 'like' END FROM generate_series($1,$2) seq JOIN posts post ON post.id=md5('linjian-perf-post-'||seq)::uuid WHERE post.visibility<>'deleted' AND seq%5<>0")
            .bind(start as i32).bind(posts.min(start+4999) as i32).execute(pool).await?;
        sqlx::query("INSERT INTO notifications(id,school_id,account_id,scope,kind,object_id,read_at,created_at) SELECT md5('linjian-perf-notification-'||seq)::uuid,post.school_id,post.author_id,'school','post_like',post.id,CASE WHEN seq%2=0 THEN now()-interval '1 day' ELSE NULL END,now()-seq*interval '1 second' FROM generate_series($1,$2) seq JOIN posts post ON post.id=md5('linjian-perf-post-'||seq)::uuid WHERE post.visibility<>'deleted' AND seq%5<>0")
            .bind(start as i32).bind(posts.min(start+4999) as i32).execute(pool).await?;
    }
    sqlx::query("INSERT INTO statistics_activity_events(event_id,account_id,school_id,kind,client_kind,occurred_at) SELECT md5('linjian-perf-activity-'||sequence)::uuid,account_id,school_id,'login','miniapp',now()-sequence*interval '1 minute' FROM linjian_perf_accounts WHERE sequence%5<>0")
        .execute(pool).await?;
    Ok(())
}

pub async fn inspect(pool: &PgPool) -> Result<Value, Failure> {
    let mut transaction = pool.begin().await?;
    sqlx::query("SET TRANSACTION READ ONLY")
        .execute(&mut *transaction)
        .await?;
    sqlx::query("SELECT set_config('statement_timeout','300s',true)")
        .execute(&mut *transaction)
        .await?;
    let result = sqlx::query_scalar(include_str!("shape.sql"))
        .fetch_one(&mut *transaction)
        .await?;
    transaction.commit().await?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "manual fixture regression; requires EMPTY confirmed LINJIAN_TEST_DATABASE_URL"]
    async fn fixture_v2_has_valid_reply_trees_history_and_source_snapshots() {
        let pool = crate::fixture::connect().await.unwrap();
        let output =
            std::env::temp_dir().join(format!("linjian-p06-fixture-{}", uuid::Uuid::new_v4()));
        crate::fixture::prepare(
            &pool,
            &output,
            "https://forum.linjian.test",
            40,
            200,
            1000,
            "balanced",
        )
        .await
        .unwrap();
        let result = inspect(&pool).await.unwrap();
        assert_eq!(result["schema_version"], 2);
        assert_eq!(result["invalid_reply_edges"], 0);
        assert!(result["text_bytes"]["max"].as_i64().unwrap() <= 16384);
        let timeout: String = sqlx::query_scalar("SHOW statement_timeout")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(timeout, "15s");
        for key in [
            "roots",
            "replies",
            "nested_replies",
            "cross_author_replies",
            "follows",
            "post_reactions",
            "notifications",
            "activity_events",
        ] {
            assert!(result[key].as_i64().unwrap() > 0, "{key}: {result}");
        }
        let post: uuid::Uuid = sqlx::query_scalar("SELECT id FROM posts ORDER BY id LIMIT 1")
            .fetch_one(&pool)
            .await
            .unwrap();
        let snapshot = crate::source::snapshot(&pool, post).await.unwrap();
        assert_eq!(snapshot["post_id"], post.to_string());
        assert_eq!(snapshot["bindings"], 0);
        let target: Value =
            serde_json::from_slice(&std::fs::read(output.join("target.json")).unwrap()).unwrap();
        assert_eq!(target["schema_version"], 2);
        assert_eq!(target["structure"]["invalid_reply_edges"], 0);
        assert!(
            crate::fixture::prepare(
                &pool,
                &output.join("second"),
                "https://forum.linjian.test",
                40,
                200,
                1000,
                "balanced"
            )
            .await
            .is_err()
        );
        pool.close().await;
        std::fs::remove_dir_all(output).unwrap();
    }
}
