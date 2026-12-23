use super::fixture::{Fixture, backend_pid, post_input, wait_any_blocked, wait_blocked};
use linjian_api::{
    business::Error,
    community::domain::CommentInput,
    miniapp_users::south::adapter::postgres::{guard_write, lock_user},
};
use std::time::Duration;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn independent_posts_complete_while_another_post_is_uncommitted() {
    overlapping_writes(false).await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn independent_comments_complete_while_another_comment_is_uncommitted() {
    overlapping_writes(true).await;
}

async fn overlapping_writes(comment: bool) {
    let fixture = Fixture::new().await;
    sqlx::query("UPDATE schools SET config=config||'{\"post_audit_mode\":\"auto\",\"comment_audit_mode\":\"auto\"}'::jsonb WHERE id=$1")
        .bind(fixture.school).execute(&fixture.pool).await.unwrap();
    let first_post = fixture
        .app
        .community
        .post_commands
        .post(
            &fixture.first,
            fixture.school,
            None,
            post_input("第一篇帖子"),
        )
        .await
        .unwrap();
    let second_post = fixture
        .app
        .community
        .post_commands
        .post(
            &fixture.second,
            fixture.school,
            None,
            post_input("第二篇帖子"),
        )
        .await
        .unwrap();
    let first_post: Uuid = first_post["id"].as_str().unwrap().parse().unwrap();
    let second_post: Uuid = second_post["id"].as_str().unwrap().parse().unwrap();
    let barrier_key = Uuid::new_v4().as_u128() as i64;
    let table = if comment { "comments" } else { "posts" };
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "CREATE FUNCTION pause_school_sharing_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.author_id='{}'::uuid THEN PERFORM pg_advisory_xact_lock({barrier_key}); END IF; RETURN NEW; END $$; CREATE CONSTRAINT TRIGGER aaa_pause_school_sharing_commit AFTER INSERT ON {table} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pause_school_sharing_commit()",
        fixture.first.id
    ))).execute(&fixture.pool).await.unwrap();
    let mut barrier = fixture.pool.begin().await.unwrap();
    let barrier_pid = backend_pid(&mut barrier).await;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(barrier_key)
        .execute(&mut *barrier)
        .await
        .unwrap();
    let app = fixture.app.clone();
    let actor = fixture.first.clone();
    let school = fixture.school;
    let first = tokio::spawn(async move {
        if comment {
            app.community
                .comments
                .comment(
                    &actor,
                    school,
                    first_post,
                    CommentInput {
                        content: "第一条评论".into(),
                        parent_id: None,
                    },
                )
                .await
        } else {
            app.community
                .post_commands
                .post(&actor, school, None, post_input("第一条写入"))
                .await
        }
    });
    let first_pid = wait_any_blocked(&fixture.pool, barrier_pid).await;
    println!(
        "P02_UNCOMMITTED_WRITER {}",
        wait_blocked(&fixture.pool, first_pid, barrier_pid).await
    );
    let second = tokio::time::timeout(Duration::from_secs(5), async {
        if comment {
            fixture
                .app
                .community
                .comments
                .comment(
                    &fixture.second,
                    school,
                    second_post,
                    CommentInput {
                        content: "第二条评论".into(),
                        parent_id: None,
                    },
                )
                .await
        } else {
            fixture
                .app
                .community
                .post_commands
                .post(&fixture.second, school, None, post_input("第二条写入"))
                .await
        }
    })
    .await;
    barrier.rollback().await.unwrap();
    let first = tokio::time::timeout(Duration::from_secs(5), first)
        .await
        .unwrap()
        .unwrap();
    let events: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox WHERE school_id=$1")
        .bind(school)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    let order_revision: i64 =
        sqlx::query_scalar("SELECT revision FROM post_order_versions WHERE school_id=$1")
            .bind(school)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    fixture.close().await;
    assert!(first.is_ok(), "first write failed: {first:?}");
    assert!(
        matches!(second, Ok(Ok(_))),
        "independent write did not complete before the first committed: {second:?}"
    );
    assert_eq!(events, if comment { 2 } else { 4 });
    assert_eq!(order_revision, if comment { 3 } else { 5 });
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn school_disable_waits_for_content_guard_then_rejects_new_writes() {
    let fixture = Fixture::new().await;
    let mut content = fixture.pool.begin().await.unwrap();
    let content_pid = backend_pid(&mut content).await;
    guard_write(&mut content, &fixture.first, fixture.school)
        .await
        .unwrap();
    let mut disabling = fixture.pool.begin().await.unwrap();
    let disable_pid = backend_pid(&mut disabling).await;
    let school = fixture.school;
    let pending = tokio::spawn(async move {
        sqlx::query("UPDATE schools SET active=false WHERE id=$1")
            .bind(school)
            .execute(&mut *disabling)
            .await
            .unwrap();
        disabling.commit().await.unwrap();
    });
    println!(
        "P02_DISABLE_LOCK_GRAPH {}",
        wait_blocked(&fixture.pool, disable_pid, content_pid).await
    );
    let sample: serde_json::Value =
        sqlx::query_scalar(include_str!("../../examples/performance/lock_sample.sql"))
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert!(
        sample["blocking_chains"]
            .as_array()
            .unwrap()
            .iter()
            .any(|chain| chain["pid"] == disable_pid
                && chain["blocking_pids"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|pid| *pid == content_pid))
    );
    println!("P02_SCOPED_LOCK_SAMPLE {sample}");
    content.commit().await.unwrap();
    tokio::time::timeout(Duration::from_secs(5), pending)
        .await
        .unwrap()
        .unwrap();
    let result = fixture
        .app
        .community
        .post_commands
        .post(&fixture.second, school, None, post_input("停用后不得写入"))
        .await;
    assert!(
        matches!(result, Err(Error::SchoolUnavailable)),
        "{result:?}"
    );
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM posts")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(count, 0);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn identity_revocations_wait_for_content_then_reject_old_sessions() {
    for change in ["inactive", "session", "membership"] {
        let fixture = Fixture::new().await;
        let mut content = fixture.pool.begin().await.unwrap();
        let content_pid = backend_pid(&mut content).await;
        guard_write(&mut content, &fixture.first, fixture.school)
            .await
            .unwrap();
        let mut mutation = fixture.pool.begin().await.unwrap();
        let mutation_pid = backend_pid(&mut mutation).await;
        let account = fixture.first.id;
        let pending = tokio::spawn(async move {
            lock_user(&mut mutation, account).await.unwrap();
            let statement = match change {
                "inactive" => "UPDATE accounts SET active=false WHERE id=$1",
                "session" => "DELETE FROM sessions WHERE account_id=$1",
                "membership" => "UPDATE school_memberships SET role='revoked' WHERE account_id=$1",
                _ => unreachable!(),
            };
            sqlx::query(statement)
                .bind(account)
                .execute(&mut *mutation)
                .await
                .unwrap();
            mutation.commit().await.unwrap();
        });
        wait_blocked(&fixture.pool, mutation_pid, content_pid).await;
        content.commit().await.unwrap();
        tokio::time::timeout(Duration::from_secs(5), pending)
            .await
            .unwrap()
            .unwrap();
        let denied = fixture
            .app
            .community
            .post_commands
            .post(
                &fixture.first,
                fixture.school,
                None,
                post_input("撤销后不得写入"),
            )
            .await;
        assert!(
            matches!(denied, Err(Error::Unauthorized)),
            "{change}: {denied:?}"
        );
        fixture
            .app
            .community
            .post_commands
            .post(
                &fixture.second,
                fixture.school,
                None,
                post_input("其他账号仍可写入"),
            )
            .await
            .unwrap();
        fixture.close().await;
    }
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn performance_lock_sample_is_scoped_to_the_test_database() {
    let fixture = Fixture::new().await;
    let sample: serde_json::Value =
        sqlx::query_scalar(include_str!("../../examples/performance/lock_sample.sql"))
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert!(sample["blocking_chains"].is_array());
    assert!(sample["lock_details"].is_array());
    assert!(sample["ungranted_locks"].is_number());
    assert_eq!(sample["blocking_chain_limit"], 64);
    fixture.close().await;
}
