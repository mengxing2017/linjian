use super::fixture::{Fixture, backend_pid, post_input, wait_any_blocked, wait_blocked};
use linjian_api::{
    business::Error, community::domain::CommentInput,
    miniapp_users::south::adapter::postgres::lock_user,
};
use std::time::Duration;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn comment_notification_and_recipient_identity_change_have_no_lock_cycle() {
    let fixture = Fixture::new().await;
    sqlx::query("UPDATE schools SET config=config||'{\"post_audit_mode\":\"auto\",\"comment_audit_mode\":\"auto\"}'::jsonb WHERE id=$1")
        .bind(fixture.school).execute(&fixture.pool).await.unwrap();
    let post = fixture
        .app
        .community
        .post_commands
        .post(
            &fixture.second,
            fixture.school,
            None,
            post_input("被评论的正文"),
        )
        .await
        .unwrap();
    let post_id: Uuid = post["id"].as_str().unwrap().parse().unwrap();
    let barrier_key = Uuid::new_v4().as_u128() as i64;
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!("CREATE FUNCTION pause_locking_test_comment() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock({barrier_key}); RETURN NEW; END $$; CREATE TRIGGER pause_locking_test_comment BEFORE INSERT ON comments FOR EACH ROW EXECUTE FUNCTION pause_locking_test_comment()")))
        .execute(&fixture.pool).await.unwrap();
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
    let commenting = tokio::spawn(async move {
        app.community
            .comments
            .comment(
                &actor,
                school,
                post_id,
                CommentInput {
                    content: "纯文本评论".into(),
                    parent_id: None,
                },
            )
            .await
    });
    let comment_pid = wait_any_blocked(&fixture.pool, barrier_pid).await;
    let mut mutation = fixture.pool.begin().await.unwrap();
    let mutation_pid = backend_pid(&mut mutation).await;
    let account = fixture.second.id;
    let mutating = tokio::spawn(async move {
        let result: Result<(), Error> = async {
            lock_user(&mut mutation, account).await?;
            sqlx::query("UPDATE miniapp_users SET status='banned',revision=revision+1 WHERE account_id=$1")
                .bind(account).execute(&mut *mutation).await?;
            sqlx::query("INSERT INTO audit_events(id,school_id,actor_id,action,object_id,detail,request_id) VALUES($1,$2,$3,'locking_test.identity_mutation',$3,'{}','locking-test')")
                .bind(Uuid::new_v4()).bind(school).bind(account).execute(&mut *mutation).await?;
            Ok(())
        }.await;
        if result.is_ok() {
            mutation.commit().await.unwrap();
        } else {
            mutation.rollback().await.unwrap();
        }
        result
    });
    println!(
        "P00_NOTIFICATION_LOCK_GRAPH {}",
        wait_blocked(&fixture.pool, mutation_pid, comment_pid).await
    );
    barrier.commit().await.unwrap();
    let commented = tokio::time::timeout(Duration::from_secs(5), commenting)
        .await
        .unwrap()
        .unwrap();
    let mutated = tokio::time::timeout(Duration::from_secs(5), mutating)
        .await
        .unwrap()
        .unwrap();
    assert!(commented.is_ok(), "comment failed: {commented:?}");
    assert!(mutated.is_ok(), "identity mutation failed: {mutated:?}");
    let comment_id: Uuid = commented.unwrap()["id"].as_str().unwrap().parse().unwrap();
    sqlx::query("SELECT linjian_comment_notifications($1)")
        .bind(comment_id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let recipients: Vec<Uuid> = sqlx::query_scalar(
        "SELECT account_id FROM notifications WHERE kind='comment' AND object_id=$1",
    )
    .bind(comment_id)
    .fetch_all(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(recipients, vec![fixture.second.id]);
    fixture.close().await;
}
