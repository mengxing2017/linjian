use super::batches::setup;
use crate::{SchoolFixtures, approve_post, phone_bindings_tests};
use chrono::{Duration, Utc};
use linjian_api::{
    business::{Error, Page, SessionKind},
    community::domain::post_seed::{CommitInput, PreviewInput, RevokeInput},
};
use serde_json::{Value, json};
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn future_seed_posts_require_both_arrival_and_approval_across_public_paths() {
    let (pool, app, manager, school) = setup("scheduled").await;
    let future = Utc::now() + Duration::days(365);
    let past = Utc::now() - Duration::days(1);
    let input: PreviewInput = serde_json::from_value(json!({
        "name":"到时展示", "authors":[{"key":"one","nickname":"仿真同学","avatar_id":0}],
        "rows":[
            {"author_key":"one","title":"未来校园活动","content":"未来校园活动正文","tags":[],"display_published_at":future},
            {"author_key":"one","title":"往期校园活动","content":"往期校园活动正文","tags":[],"display_published_at":past}
        ]
    })).unwrap();
    let preview = app
        .post_seeds
        .preview(&manager, school, input)
        .await
        .unwrap();
    assert_eq!(preview["preview_payload"]["errors"], json!([]));
    let batch: Uuid = preview["id"].as_str().unwrap().parse().unwrap();
    let commit = || CommitInput {
        revision: preview["revision"].as_i64().unwrap(),
        digest: preview["preview_digest"].as_str().unwrap().into(),
        idempotency_key: batch,
    };
    app.post_seeds
        .commit(&manager, school, batch, commit())
        .await
        .unwrap();
    app.post_seeds
        .commit(&manager, school, batch, commit())
        .await
        .unwrap();
    let posts: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM posts WHERE seed_batch_id=$1 ORDER BY display_published_at DESC",
    )
    .bind(batch)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(posts.len(), 2);
    let scheduled = posts[0];
    let due = posts[1];
    let member_id = app
        .identity
        .bootstrap(
            "scheduled-reader",
            "读者",
            "test-password-at-least-12",
            false,
        )
        .await
        .unwrap();
    app.schools
        .grant(&manager, school, member_id, "member")
        .await
        .unwrap();
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'读者') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile")
        .bind(member_id).execute(&pool).await.unwrap();
    phone_bindings_tests::verify_fixture_phone(&pool, member_id).await;
    let (_, reader) = app
        .identity
        .0
        .session(member_id, SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert!(
        app.community
            .posts(&reader, school, Page::default())
            .await
            .unwrap()
            .is_empty()
    );
    assert!(matches!(
        app.community.detail(&reader, school, due).await,
        Err(Error::NotFound)
    ));
    for post in &posts {
        approve_post(&pool, &manager, *post).await;
    }
    let visible = app
        .community
        .posts(&reader, school, Page::default())
        .await
        .unwrap();
    assert_eq!(visible.len(), 1);
    assert_eq!(visible[0]["id"], due.to_string());
    let summaries = app
        .community
        .post_summaries(
            &reader,
            school,
            Page {
                search: Some("未来校园".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(summaries.is_empty());
    for (post, expected_visible) in [(scheduled, false), (due, true)] {
        let result = app
            .statistics
            .validate_activity(
                &reader,
                &linjian_api::statistics::domain::ActivityInput {
                    event_id: Uuid::new_v4(),
                    kind: "post_open".into(),
                    school_id: school,
                    post_id: Some(post),
                },
            )
            .await;
        if expected_visible {
            result.unwrap();
        } else {
            assert!(matches!(result, Err(Error::NotFound)));
        }
    }
    assert!(matches!(
        app.community.detail(&reader, school, scheduled).await,
        Err(Error::NotFound)
    ));
    assert!(matches!(
        app.community
            .interaction_state(&reader, school, scheduled)
            .await,
        Err(Error::NotFound)
    ));
    for kind in ["like", "collect"] {
        assert!(matches!(
            app.community
                .react(&reader, school, scheduled, kind, true)
                .await,
            Err(Error::NotFound)
        ));
    }
    assert!(matches!(
        app.community
            .comment(
                &reader,
                school,
                scheduled,
                serde_json::from_value(json!({"content":"不能提前评论"})).unwrap()
            )
            .await,
        Err(Error::NotFound)
    ));
    assert!(matches!(
        app.community
            .case(
                &reader,
                school,
                serde_json::from_value(
                    json!({"kind":"report","post_id":scheduled,"content":"不能提前举报"})
                )
                .unwrap()
            )
            .await,
        Err(Error::NotFound)
    ));
    let managed = app
        .community
        .detail(&manager, school, scheduled)
        .await
        .unwrap();
    assert_eq!(managed["id"], scheduled.to_string());
    let state = app
        .community
        .interaction_state(&manager, school, scheduled)
        .await
        .unwrap();
    assert!(!state.can_interact && !state.can_share);
    let browse: i64 = sqlx::query_scalar("SELECT browse FROM posts WHERE id=$1")
        .bind(scheduled)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(browse, 0);
    let (before, at, pending, hidden, ordinary): (bool, bool, bool, bool, bool) = sqlx::query_as(
        "SELECT linjian_post_public_at(p,p.display_published_at-interval '1 millisecond'),
                linjian_post_public_at(p,p.display_published_at),
                linjian_post_public_at(jsonb_populate_record(p,'{\"audit_status\":\"pending\"}'::jsonb),p.display_published_at),
                linjian_post_public_at(jsonb_populate_record(p,'{\"visibility\":\"hidden\"}'::jsonb),p.display_published_at),
                linjian_post_public_at(jsonb_populate_record(p,'{\"created_via\":\"web\"}'::jsonb),statement_timestamp())
         FROM posts p WHERE p.id=$1")
        .bind(scheduled).fetch_one(&pool).await.unwrap();
    assert!(!before && at && !pending && !hidden && ordinary);
    assert!(
        sqlx::query("UPDATE posts SET display_published_at=now() WHERE id=$1")
            .bind(scheduled)
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(
        app.community
            .detail(&reader, Uuid::new_v4(), scheduled)
            .await
            .is_err()
    );
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox WHERE post_id=ANY($1)")
        .bind(&posts)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(outbox, 0);
    let batch_view: Value = app
        .post_seeds
        .read(&manager, school, "detail", Some(batch), Default::default())
        .await
        .unwrap();
    app.post_seeds
        .revoke(
            &manager,
            school,
            batch,
            RevokeInput {
                revision: batch_view["revision"].as_i64().unwrap(),
                reason: "撤销计划展示".into(),
            },
        )
        .await
        .unwrap();
    let revoked: bool = sqlx::query_scalar(
        "SELECT linjian_post_public_at(p,p.display_published_at) FROM posts p WHERE id=$1",
    )
    .bind(scheduled)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(!revoked);
    assert!(
        app.community
            .posts(&reader, school, Page::default())
            .await
            .unwrap()
            .is_empty()
    );
}
