use super::fixture::{Fixture, post_input};
use linjian_api::community::domain::CommentInput;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn concurrent_cross_replies_preserve_parent_context_and_notification_deduplication() {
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
            post_input("第一位作者"),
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
            post_input("第二位作者"),
        )
        .await
        .unwrap();
    let first_post: Uuid = first_post["id"].as_str().unwrap().parse().unwrap();
    let second_post: Uuid = second_post["id"].as_str().unwrap().parse().unwrap();
    let first_root = fixture
        .app
        .community
        .comments
        .comment(
            &fixture.second,
            fixture.school,
            first_post,
            CommentInput {
                content: "对方的根评论".into(),
                parent_id: None,
            },
        )
        .await
        .unwrap();
    let second_root = fixture
        .app
        .community
        .comments
        .comment(
            &fixture.first,
            fixture.school,
            second_post,
            CommentInput {
                content: "另一条根评论".into(),
                parent_id: None,
            },
        )
        .await
        .unwrap();
    let first_root: Uuid = first_root["id"].as_str().unwrap().parse().unwrap();
    let second_root: Uuid = second_root["id"].as_str().unwrap().parse().unwrap();
    let (first_reply, second_reply) =
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            tokio::join!(
                fixture.app.community.comments.comment(
                    &fixture.first,
                    fixture.school,
                    first_post,
                    CommentInput {
                        content: "回复第一条".into(),
                        parent_id: Some(first_root)
                    }
                ),
                fixture.app.community.comments.comment(
                    &fixture.second,
                    fixture.school,
                    second_post,
                    CommentInput {
                        content: "回复第二条".into(),
                        parent_id: Some(second_root)
                    }
                )
            )
        })
        .await
        .unwrap();
    for (reply, parent, author, recipient) in [
        (
            first_reply.unwrap(),
            first_root,
            fixture.first.id,
            fixture.second.id,
        ),
        (
            second_reply.unwrap(),
            second_root,
            fixture.second.id,
            fixture.first.id,
        ),
    ] {
        assert_eq!(reply["author_id"], author.to_string());
        assert_eq!(reply["reply_context"]["id"], parent.to_string());
        let reply_id: Uuid = reply["id"].as_str().unwrap().parse().unwrap();
        sqlx::query("SELECT linjian_comment_notifications($1)")
            .bind(reply_id)
            .execute(&fixture.pool)
            .await
            .unwrap();
        let recipients: Vec<Uuid> = sqlx::query_scalar(
            "SELECT account_id FROM notifications WHERE kind='comment' AND object_id=$1",
        )
        .bind(reply_id)
        .fetch_all(&fixture.pool)
        .await
        .unwrap();
        assert_eq!(recipients, vec![recipient]);
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM comments")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(count, 4);
    fixture.close().await;
}
