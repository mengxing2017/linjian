use super::fixture::{Fixture, activity, backend_pid, wait_blocked};
use linjian_api::miniapp_users::south::adapter::postgres::{guard_privacy_write, guard_write};
use std::time::Duration;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn activity_foreign_keys_do_not_deadlock_a_writer_waiting_for_school() {
    batch_and_writer(false).await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn activity_foreign_keys_do_not_deadlock_a_privacy_write() {
    batch_and_writer(true).await;
}

async fn batch_and_writer(privacy: bool) {
    let fixture = Fixture::new().await;
    let mut batch = fixture.pool.begin().await.unwrap();
    let batch_pid = backend_pid(&mut batch).await;
    activity(&mut batch, &fixture.first, fixture.school)
        .await
        .unwrap();
    let mut writing = fixture.pool.begin().await.unwrap();
    let writer_pid = backend_pid(&mut writing).await;
    let actor = fixture.second.clone();
    let school = fixture.school;
    let writer = tokio::spawn(async move {
        let result = if privacy {
            guard_privacy_write(&mut writing, &actor, school).await
        } else {
            guard_write(&mut writing, &actor, school).await
        };
        writing.rollback().await.unwrap();
        result
    });
    let graph = wait_blocked(&fixture.pool, writer_pid, batch_pid).await;
    println!("P00_LOCK_GRAPH {graph}");
    let inserted = tokio::time::timeout(
        Duration::from_secs(5),
        activity(&mut batch, &fixture.second, fixture.school),
    )
    .await
    .unwrap();
    if let Err(error) = &inserted {
        println!("P00_DATABASE_ERROR {error:?}");
    }
    if inserted.is_ok() {
        batch.commit().await.unwrap();
    } else {
        batch.rollback().await.unwrap();
    }
    let guarded = tokio::time::timeout(Duration::from_secs(5), writer)
        .await
        .unwrap()
        .unwrap();
    assert!(inserted.is_ok(), "activity insert failed: {inserted:?}");
    assert!(guarded.is_ok(), "writer failed: {guarded:?}");
    let events: i64 = sqlx::query_scalar("SELECT count(*) FROM statistics_activity_events")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(events, 2);
    fixture.close().await;
}
