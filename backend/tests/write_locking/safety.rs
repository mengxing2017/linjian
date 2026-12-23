use super::fixture::{Fixture, backend_pid, post_input, wait_blocked};
use linjian_api::{
    business::Error,
    miniapp_users::south::adapter::postgres::{guard_write, lock_user},
};
use std::time::Duration;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn text_post_still_creates_audited_content() {
    let fixture = Fixture::new().await;
    let created = fixture
        .app
        .community
        .post_commands
        .post(
            &fixture.first,
            fixture.school,
            None,
            post_input("锁序回归正文"),
        )
        .await
        .unwrap();
    assert_eq!(created["content"], "锁序回归正文");
    assert_eq!(created["author_id"], fixture.first.id.to_string());
    let audits: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_events WHERE action='post.create'")
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(audits, 1);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn content_guard_still_blocks_identity_mutation_until_transaction_end() {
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
        sqlx::query(
            "UPDATE miniapp_users SET status='banned',revision=revision+1 WHERE account_id=$1",
        )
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
    assert!(matches!(
        fixture
            .app
            .community
            .post_commands
            .post(
                &fixture.first,
                fixture.school,
                None,
                post_input("必须拒绝旧身份")
            )
            .await,
        Err(Error::MiniappBanned)
    ));
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn guard_rechecks_state_after_waiting_for_committed_mutation() {
    for change in ["banned", "inactive", "session", "membership", "school"] {
        let fixture = Fixture::new().await;
        let mut mutation = fixture.pool.begin().await.unwrap();
        let mutation_pid = backend_pid(&mut mutation).await;
        if change == "school" {
            sqlx::query("UPDATE schools SET active=false WHERE id=$1")
                .bind(fixture.school)
                .execute(&mut *mutation)
                .await
                .unwrap();
        } else {
            lock_user(&mut mutation, fixture.first.id).await.unwrap();
            let statement = match change {
                "banned" => {
                    "UPDATE miniapp_users SET status='banned',revision=revision+1 WHERE account_id=$1"
                }
                "inactive" => "UPDATE accounts SET active=false WHERE id=$1",
                "session" => "DELETE FROM sessions WHERE account_id=$1",
                "membership" => "UPDATE school_memberships SET role='revoked' WHERE account_id=$1",
                _ => unreachable!(),
            };
            sqlx::query(statement)
                .bind(fixture.first.id)
                .execute(&mut *mutation)
                .await
                .unwrap();
        }
        let mut writing = fixture.pool.begin().await.unwrap();
        let writing_pid = backend_pid(&mut writing).await;
        let actor = fixture.first.clone();
        let school = fixture.school;
        let pending = tokio::spawn(async move {
            let result = guard_write(&mut writing, &actor, school).await;
            writing.rollback().await.unwrap();
            result
        });
        wait_blocked(&fixture.pool, writing_pid, mutation_pid).await;
        mutation.commit().await.unwrap();
        let result = tokio::time::timeout(Duration::from_secs(5), pending)
            .await
            .unwrap()
            .unwrap();
        match change {
            "banned" => assert!(matches!(result, Err(Error::MiniappBanned))),
            "school" => assert!(matches!(result, Err(Error::SchoolUnavailable))),
            _ => assert!(
                matches!(result, Err(Error::Unauthorized)),
                "{change}: {result:?}"
            ),
        }
        fixture.close().await;
    }
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn failed_text_write_rolls_back_content_audit_publication_and_outbox() {
    let fixture = Fixture::new().await;
    sqlx::query(
        "UPDATE schools SET config=config||'{\"post_audit_mode\":\"auto\"}'::jsonb WHERE id=$1",
    )
    .bind(fixture.school)
    .execute(&fixture.pool)
    .await
    .unwrap();
    sqlx::raw_sql("CREATE FUNCTION reject_locking_test_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='post.create' THEN RAISE EXCEPTION 'test rollback' USING ERRCODE='23514'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_locking_test_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION reject_locking_test_audit()")
        .execute(&fixture.pool).await.unwrap();
    assert!(
        fixture
            .app
            .community
            .post_commands
            .post(
                &fixture.first,
                fixture.school,
                None,
                post_input("必须整体回滚")
            )
            .await
            .is_err()
    );
    for table in [
        "posts",
        "audit_events",
        "moderation_events",
        "forum_publication_snapshots",
        "forum_outbox",
    ] {
        let count: i64 =
            sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT count(*) FROM {table}")))
                .fetch_one(&fixture.pool)
                .await
                .unwrap();
        assert_eq!(count, 0, "partial commit in {table}");
    }
    fixture.close().await;
}
