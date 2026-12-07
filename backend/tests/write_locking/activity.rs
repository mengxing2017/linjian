use super::fixture::{Fixture, activity};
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
    activity(&mut batch, &fixture.first, fixture.school)
        .await
        .unwrap();
    let mut writing = fixture.pool.begin().await.unwrap();
    let actor = fixture.second.clone();
    let school = fixture.school;
    let guarded = tokio::time::timeout(Duration::from_secs(5), async move {
        let result = if privacy {
            guard_privacy_write(&mut writing, &actor, school).await
        } else {
            guard_write(&mut writing, &actor, school).await
        };
        writing.rollback().await.unwrap();
        result
    })
    .await;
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
    assert!(inserted.is_ok(), "activity insert failed: {inserted:?}");
    assert!(
        matches!(guarded, Ok(Ok(()))),
        "writer must not wait for activity foreign keys: {guarded:?}"
    );
    let events: i64 = sqlx::query_scalar("SELECT count(*) FROM statistics_activity_events")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(events, 2);
    fixture.close().await;
}
