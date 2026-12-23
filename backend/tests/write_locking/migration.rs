use super::fixture::{Fixture, post_input};
use linjian_api::database;
use serde_json::Value;
use std::borrow::Cow;

async fn definitions(fixture: &Fixture) -> Vec<String> {
    sqlx::query_scalar("SELECT prosrc FROM pg_proc WHERE oid IN ('forum_enqueue_post()'::regprocedure,'forum_create_source_intent(posts,text)'::regprocedure) ORDER BY proname")
        .fetch_all(&fixture.pool).await.unwrap()
}

fn normalize(body: &str) -> String {
    body.lines()
        .filter(|line| !line.trim_start().starts_with("--"))
        .collect::<Vec<_>>()
        .join(" ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

async fn publication(fixture: &Fixture) -> Value {
    sqlx::query_scalar("SELECT jsonb_build_object('posts',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM posts p),'events',(SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM forum_outbox o),'versions',(SELECT jsonb_agg(to_jsonb(v) ORDER BY post_id) FROM forum_source_versions v),'snapshots',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM forum_publication_snapshots s))")
        .fetch_one(&fixture.pool).await.unwrap()
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn school_lock_migration_only_changes_lock_modes_and_preserves_publication() {
    let previous = sqlx::migrate::Migrator {
        migrations: Cow::Owned(
            database::MIGRATOR
                .iter()
                .filter(|migration| migration.version < 20)
                .cloned()
                .collect(),
        ),
        ..sqlx::migrate::Migrator::DEFAULT
    };
    let fixture = Fixture::with_migrator(&previous).await;
    sqlx::query(
        "UPDATE schools SET config=config||'{\"post_audit_mode\":\"auto\"}'::jsonb WHERE id=$1",
    )
    .bind(fixture.school)
    .execute(&fixture.pool)
    .await
    .unwrap();
    fixture
        .app
        .community
        .post_commands
        .post(
            &fixture.first,
            fixture.school,
            None,
            post_input("迁移前已发布正文"),
        )
        .await
        .unwrap();
    let old = definitions(&fixture).await;
    let before = publication(&fixture).await;
    database::migrate(&fixture.pool).await.unwrap();
    let new = definitions(&fixture).await;
    assert_eq!(old.len(), 2);
    assert_eq!(new.len(), 2);
    for (old, new) in old.iter().zip(&new) {
        assert!(old.contains("FROM schools WHERE") && old.contains("FOR UPDATE"));
        assert_eq!(
            normalize(&old.replace("FOR UPDATE", "FOR SHARE")),
            normalize(new)
        );
    }
    assert_eq!(before, publication(&fixture).await);
    let triggers: i64 = sqlx::query_scalar("SELECT count(*) FROM pg_trigger WHERE tgrelid='posts'::regclass AND tgfoid='forum_enqueue_post()'::regprocedure AND NOT tgisinternal")
        .fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(triggers, 1);
    let deferred: bool = sqlx::query_scalar("SELECT tgdeferrable AND tginitdeferred FROM pg_trigger WHERE tgrelid='posts'::regclass AND tgname='forum_post_order_version'")
        .fetch_one(&fixture.pool).await.unwrap();
    assert!(deferred);
    fixture
        .app
        .community
        .post_commands
        .post(
            &fixture.second,
            fixture.school,
            None,
            post_input("迁移后已发布正文"),
        )
        .await
        .unwrap();
    let events: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM forum_outbox WHERE forum_publication_is_current(id)",
    )
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(events, 2);
    fixture.close().await;
}
