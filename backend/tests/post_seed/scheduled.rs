use super::batches::setup;
use crate::{
    Body, Request, SchoolFixtures, ServiceExt, StatusCode, approve_post, phone_bindings_tests,
};
use chrono::{Duration, Utc};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Error, Page, SessionKind},
    community::domain::{
        content_preference::ContentTarget,
        post_seed::{CommitInput, PreviewInput, RevokeInput},
        user_profile::ProfileList,
    },
    content_publication::{
        domain::{Failure, Link, Preparation},
        north::local::worker::Worker as PreparationWorker,
        south::port::MiniappLinkProvider,
    },
    outbox::{
        north::local::delivery_worker::Worker as DeliveryWorker,
        south::port::{Delivery, DeliveryResult, ReceiptResult, SourceTransport},
    },
    source_access::{north::local::BindingInput, south::adapter::postgres::Repository},
};
use serde_json::{Value, json};
use uuid::Uuid;

struct NoLink;

impl MiniappLinkProvider for NoLink {
    async fn generate(&self, _: &Preparation) -> Result<Link, Failure> {
        panic!("simulated post requested a miniapp link")
    }
}

#[derive(Default)]
struct Receiver(std::sync::Mutex<Vec<Uuid>>);

impl SourceTransport for Receiver {
    async fn deliver(&self, delivery: &Delivery) -> DeliveryResult {
        self.0.lock().unwrap().push(delivery.id);
        Ok(ReceiptResult {
            id: Uuid::new_v4(),
            status: "received".into(),
            summary: json!({}),
        })
    }
}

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
    let mut reuse = input.clone();
    let preview = app
        .post_seeds
        .preview(&manager, school, input)
        .await
        .unwrap();
    assert_eq!(preview["preview_payload"]["errors"], json!([]));
    let batch: Uuid = preview["id"].as_str().unwrap().parse().unwrap();
    let author: Uuid = preview["preview_payload"]["authors"][0]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    reuse.authors[0].existing_id = Some(author);
    reuse.rows.remove(0);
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
    let (connection, version, source) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO source_connections(id,name,source_id,origin,key_id,checked_at) VALUES($1,'test',$2,'https://keeper.example.com','test-key',now())")
        .bind(connection).bind(source).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO source_connection_versions(id,connection_id,revision,source_id,origin) VALUES($1,$2,1,$3,'https://keeper.example.com')")
        .bind(version).bind(connection).bind(source).execute(&pool).await.unwrap();
    sqlx::query("UPDATE source_active_configuration SET connection_id=$1")
        .bind(connection)
        .execute(&pool)
        .await
        .unwrap();
    Repository(pool.clone())
        .bind(
            &manager,
            school,
            connection,
            BindingInput {
                route_id: "seed-route".into(),
                active: true,
            },
            0,
            1,
        )
        .await
        .unwrap();
    let preparation = PreparationWorker::new(
        linjian_api::content_publication::south::adapter::postgres::Repository(pool.clone()),
    );
    let delivery = DeliveryWorker::new(linjian_api::outbox::south::adapter::postgres::Repository(
        pool.clone(),
    ));
    let receiver = Receiver::default();
    let member_id = app
        .managed_accounts
        .bootstrap(
            "scheduled-reader",
            "读者",
            "test-password-at-least-12",
            false,
        )
        .await
        .unwrap();
    app.grant(&manager, school, member_id, "member")
        .await
        .unwrap();
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'读者') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile")
        .bind(member_id).execute(&pool).await.unwrap();
    phone_bindings_tests::verify_fixture_phone(&pool, member_id).await;
    let (token, reader) = IdentityRepository(app.pool.clone())
        .session(member_id, SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert!(
        app.community
            .posts
            .posts(&reader, school, Page::default())
            .await
            .unwrap()
            .is_empty()
    );
    assert!(matches!(
        app.community.posts.detail(&reader, school, due).await,
        Err(Error::NotFound)
    ));
    approve_post(&pool, &manager, scheduled).await;
    assert!(!preparation.run_with(&NoLink).await.unwrap());
    assert!(!delivery.run_with(&receiver).await.unwrap());
    assert!(matches!(
        app.community
            .user_profiles
            .user_profile(&reader, school, author)
            .await,
        Err(Error::NotFound)
    ));
    approve_post(&pool, &manager, due).await;
    assert!(
        app.community
            .posts
            .detail(&reader, school, due)
            .await
            .is_ok()
    );
    assert!(preparation.run_with(&NoLink).await.unwrap());
    assert!(delivery.run_with(&receiver).await.unwrap());
    assert!(!preparation.run_with(&NoLink).await.unwrap());
    assert!(!delivery.run_with(&receiver).await.unwrap());
    let events: Vec<(Uuid, String, Option<String>, i32)> = sqlx::query_as(
        "SELECT id,delivery_state,receipt_status,attempts FROM forum_outbox
         WHERE school_id=$1 AND post_id=ANY($2) AND trigger_type='review_publication'
         ORDER BY CASE WHEN post_id=$3 THEN 0 ELSE 1 END",
    )
    .bind(school)
    .bind(&posts)
    .bind(due)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(events.len(), 2);
    assert_eq!(events[0].1, "accepted");
    assert_eq!(events[0].2.as_deref(), Some("received"));
    assert_eq!(events[1].1, "preparing_content");
    assert_eq!(events[1].3, 0);
    assert_eq!(*receiver.0.lock().unwrap(), vec![events[0].0]);
    let profile = app
        .community
        .user_profiles
        .user_profile(&reader, school, author)
        .await
        .unwrap();
    assert_eq!(profile.id, author);
    assert_eq!(profile.stats.post_count, 1);
    assert!(!profile.viewer.can_follow);
    let avatar_version = profile.avatar_version.as_deref().unwrap();
    let profile_posts = app
        .community
        .user_profiles
        .user_profile_list(&reader, school, author, ProfileList::Posts, Page::default())
        .await
        .unwrap();
    assert_eq!(profile_posts.len(), 1);
    assert_eq!(profile_posts[0]["id"], due.to_string());
    let router = linjian_api::http::app_router(app.clone());
    let profile_path = format!("/api/v1/schools/{school}/community-users/{author}");
    for path in [
        profile_path.as_str(),
        profile.avatar_url.as_deref().unwrap(),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::get(path)
                    .header("Authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }
    let response = router
        .oneshot(Request::get(&profile_path).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    assert!(matches!(
        app.community
            .interaction
            .follow(&reader, school, author, true)
            .await,
        Err(Error::NotFound)
    ));
    let other_school: Uuid = app
        .schools
        .create(
            &manager,
            "其他仿真测试校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    app.grant(&manager, other_school, member_id, "member")
        .await
        .unwrap();
    let (_, reader_with_other_membership) = IdentityRepository(app.pool.clone())
        .session(member_id, SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert!(matches!(
        app.community
            .user_profiles
            .user_profile(&reader_with_other_membership, other_school, author)
            .await,
        Err(Error::NotFound)
    ));
    app.community
        .content_preferences
        .set_content_preference(&reader, school, ContentTarget::Post, due, true)
        .await
        .unwrap();
    assert!(matches!(
        app.community
            .user_profiles
            .user_profile(&reader, school, author)
            .await,
        Err(Error::NotFound)
    ));
    app.community
        .content_preferences
        .set_content_preference(&reader, school, ContentTarget::Post, due, false)
        .await
        .unwrap();
    let visible = app
        .community
        .posts
        .posts(&reader, school, Page::default())
        .await
        .unwrap();
    assert_eq!(visible.len(), 1);
    assert_eq!(visible[0]["id"], due.to_string());
    let summaries = app
        .community
        .posts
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
            .statistics_activity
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
        app.community.posts.detail(&reader, school, scheduled).await,
        Err(Error::NotFound)
    ));
    assert!(matches!(
        app.community
            .interaction
            .interaction_state(&reader, school, scheduled)
            .await,
        Err(Error::NotFound)
    ));
    for kind in ["like", "collect"] {
        assert!(matches!(
            app.community
                .interaction
                .react(&reader, school, scheduled, kind, true)
                .await,
            Err(Error::NotFound)
        ));
    }
    assert!(matches!(
        app.community
            .comments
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
            .cases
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
        .posts
        .detail(&manager, school, scheduled)
        .await
        .unwrap();
    assert_eq!(managed["id"], scheduled.to_string());
    let state = app
        .community
        .interaction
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
            .posts
            .detail(&reader, Uuid::new_v4(), scheduled)
            .await
            .is_err()
    );
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox WHERE post_id=ANY($1)")
        .bind(&posts)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(outbox, 2);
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
    assert!(matches!(
        app.community
            .user_profiles
            .user_profile_list(&reader, school, author, ProfileList::Posts, Page::default())
            .await,
        Err(Error::NotFound)
    ));
    assert!(matches!(
        app.community_avatars
            .user_avatar(&reader, school, author, avatar_version)
            .await,
        Err(Error::NotFound)
    ));
    assert!(
        app.community
            .posts
            .posts(&reader, school, Page::default())
            .await
            .unwrap()
            .is_empty()
    );
    let reused = app
        .post_seeds
        .preview(&manager, school, reuse)
        .await
        .unwrap();
    let reused_batch = reused["id"].as_str().unwrap().parse().unwrap();
    app.post_seeds
        .commit(
            &manager,
            school,
            reused_batch,
            CommitInput {
                revision: reused["revision"].as_i64().unwrap(),
                digest: reused["preview_digest"].as_str().unwrap().into(),
                idempotency_key: reused_batch,
            },
        )
        .await
        .unwrap();
    let reused_post: Uuid =
        sqlx::query_scalar("SELECT id FROM posts WHERE seed_batch_id=$1 AND author_id=$2")
            .bind(reused_batch)
            .bind(author)
            .fetch_one(&pool)
            .await
            .unwrap();
    approve_post(&pool, &manager, reused_post).await;
    let reopened = app
        .community
        .user_profiles
        .user_profile(&reader, school, author)
        .await
        .unwrap();
    assert_eq!(reopened.id, author);
    assert_eq!(reopened.avatar_version, profile.avatar_version);
    assert_eq!(reopened.stats.post_count, 1);
}
