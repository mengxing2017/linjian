use super::fixture::{Fixture, backend_pid, post_input, wait_any_blocked, wait_blocked};
use linjian_api::{
    business::{Decision, Error},
    community::domain::{
        post_management::{PostManagementFilters, ReorderPostRow, ReorderPostsInput},
        review,
    },
    miniapp_users::south::adapter::postgres::guard_write,
};
use std::time::Duration;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn moderation_does_not_upgrade_the_shared_school_guard() {
    let fixture = Fixture::new().await;
    let admin = fixture.administrator().await;
    let post = fixture
        .app
        .community
        .post_commands
        .post(
            &fixture.first,
            fixture.school,
            None,
            post_input("待审核正文"),
        )
        .await
        .unwrap();
    let post_id: Uuid = post["id"].as_str().unwrap().parse().unwrap();
    let mut content = fixture.pool.begin().await.unwrap();
    guard_write(&mut content, &fixture.second, fixture.school)
        .await
        .unwrap();
    let result = tokio::time::timeout(
        Duration::from_secs(5),
        fixture.app.community.reviews.moderate(
            &admin,
            fixture.school,
            post_id,
            Decision {
                revision: post["revision"].as_i64().unwrap(),
                decision: "approved".into(),
                reason: "共享学校保护回归".into(),
                review_digest: Some(review::digest(&post).unwrap()),
            },
            false,
        ),
    )
    .await;
    content.rollback().await.unwrap();
    assert!(
        matches!(result, Ok(Ok(_))),
        "moderation upgraded school lock: {result:?}"
    );
    let events: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM forum_outbox WHERE forum_publication_is_current(id)",
    )
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(events, 1);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn reorder_waits_before_locking_versions_or_posts_and_rechecks_the_version() {
    let fixture = Fixture::new().await;
    let admin = fixture.administrator().await;
    for (actor, text) in [
        (&fixture.first, "第一篇正文"),
        (&fixture.second, "第二篇正文"),
    ] {
        fixture
            .app
            .community
            .post_commands
            .post(actor, fixture.school, None, post_input(text))
            .await
            .unwrap();
    }
    let page = fixture
        .app
        .community
        .post_management
        .management_list(
            &admin,
            fixture.school,
            PostManagementFilters {
                is_top: Some(false),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let input = ReorderPostsInput {
        order_revision: page.order_revision,
        is_top: false,
        page: 1,
        page_size: 30,
        original: page
            .items
            .iter()
            .map(|item| ReorderPostRow {
                id: item.post.id,
                revision: item.post.revision,
            })
            .collect(),
        ordered_ids: page.items.iter().rev().map(|item| item.post.id).collect(),
    };
    let mut content = fixture.pool.begin().await.unwrap();
    let content_pid = backend_pid(&mut content).await;
    guard_write(&mut content, &fixture.first, fixture.school)
        .await
        .unwrap();
    let app = fixture.app.clone();
    let school = fixture.school;
    let pending = tokio::spawn(async move {
        app.community
            .post_management
            .management_reorder(&admin, school, input)
            .await
    });
    let reorder_pid = wait_any_blocked(&fixture.pool, content_pid).await;
    println!(
        "P02_REORDER_LOCK_GRAPH {}",
        wait_blocked(&fixture.pool, reorder_pid, content_pid).await
    );
    sqlx::query("UPDATE posts SET sort_order=sort_order+1,revision=revision+1 WHERE id=$1")
        .bind(page.items[0].post.id)
        .execute(&mut *content)
        .await
        .unwrap();
    let visible: i64 =
        sqlx::query_scalar("SELECT revision FROM post_order_versions WHERE school_id=$1")
            .bind(school)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(visible, page.order_revision);
    tokio::time::timeout(Duration::from_secs(5), content.commit())
        .await
        .unwrap()
        .unwrap();
    let result = tokio::time::timeout(Duration::from_secs(5), pending)
        .await
        .unwrap()
        .unwrap();
    assert!(matches!(result, Err(Error::Conflict)), "{result:?}");
    let committed: i64 =
        sqlx::query_scalar("SELECT revision FROM post_order_versions WHERE school_id=$1")
            .bind(school)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(committed, page.order_revision + 1);
    let mut rollback = fixture.pool.begin().await.unwrap();
    sqlx::query("UPDATE posts SET sort_order=sort_order+1 WHERE id=$1")
        .bind(page.items[0].post.id)
        .execute(&mut *rollback)
        .await
        .unwrap();
    rollback.rollback().await.unwrap();
    let after_rollback: i64 =
        sqlx::query_scalar("SELECT revision FROM post_order_versions WHERE school_id=$1")
            .bind(school)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(after_rollback, committed);
    fixture.close().await;
}
