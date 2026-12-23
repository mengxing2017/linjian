use crate::{
    Body, PgPool, Request, SchoolFixtures, ServiceExt, StatusCode, Uuid, Value, approve_post,
    bootstrap, database, isolated, json, phone_bindings_tests, to_bytes,
};
use chrono::{DateTime, Duration, Utc};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Actor, Error, SessionKind},
    community::domain::hot_posts::{
        AdminCommand, HotPostPolicy, HotPostsQuery, Period, PeriodRequest, Preview,
        RecommendationInput, RecommendationQuery, Settings,
    },
};

async fn post_at(pool: &PgPool, actor: &Actor, school: Uuid, id: Uuid, time: DateTime<Utc>) {
    sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content,display_published_at) VALUES('web',$1,$2,$3,$4,'正文',$5)")
        .bind(id).bind(school).bind(actor.id).bind(format!("热榜帖子 {id}")).bind(time)
        .execute(pool).await.unwrap();
    approve_post(pool, actor, id).await;
}

async fn comments(pool: &PgPool, actor: &Actor, school: Uuid, post: Uuid, amount: i32) {
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status) SELECT gen_random_uuid(),$1,$2,$3,'有效评论','approved' FROM generate_series(1,$4)")
        .bind(school).bind(post).bind(actor.id).bind(amount).execute(pool).await.unwrap();
}

async fn ranking_at(
    pool: &PgPool,
    school: Uuid,
    time: DateTime<Utc>,
    limit: i64,
) -> Vec<(Uuid, Uuid, i64, String, String, bool, i64, i64)> {
    let policy = HotPostPolicy::default();
    sqlx::query_as(include_str!(
        "../../src/community/south/adapter/postgres/hot_posts.sql"
    ))
    .bind(school)
    .bind(time - policy.window)
    .bind(time)
    .bind(policy.comment_weight)
    .bind(policy.offset_hours)
    .bind(policy.exponent)
    .bind(policy.minimum_engagement)
    .bind(limit)
    .bind(Uuid::nil())
    .bind(Vec::<Uuid>::new())
    .bind(limit)
    .bind(time)
    .fetch_all(pool)
    .await
    .unwrap()
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn hot_ranking_periods_capacity_recent_quota_and_invalidation() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_hot_management_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, root_actor) = IdentityRepository(app.pool.clone())
        .session(
            root,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school = app
        .schools
        .create(
            &root_actor,
            "测试学校",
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
    let other: Uuid = app
        .schools
        .create(
            &root_actor,
            "其他学校",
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
    let manager = app
        .managed_accounts
        .bootstrap(
            "school-hot-admin",
            "本校管理员",
            "test-password-at-least-12",
            false,
        )
        .await
        .unwrap();
    sqlx::query("INSERT INTO school_memberships(school_id, account_id, role) VALUES ($1, $2, 'admin'), ($3, $2, 'operator')")
        .bind(school).bind(manager).bind(other).execute(&pool).await.unwrap();
    let (token, actor) = IdentityRepository(app.pool.clone())
        .session(
            manager,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    assert!(!actor.platform_admin);
    for permission in ["operation.hot-ranking.read", "operation.hot-ranking.manage"] {
        assert!(actor.has_permission(school, permission));
        assert!(!actor.has_permission(other, permission));
    }
    assert!(
        app.community
            .hot_posts
            .manage_hot_ranking(&actor, school, AdminCommand::Settings)
            .await
            .is_ok()
    );
    let config = Settings {
        week_enabled: true,
        month_enabled: true,
        default_period: Some(Period::Month),
        week_limit: 3,
        month_limit: 3,
        revision: 0,
    };
    let router = linjian_api::http::app_router(app.clone());
    for (target, origin, csrf, status) in [
        (school, "http://localhost:5173", None, StatusCode::FORBIDDEN),
        (
            school,
            "http://localhost:5174",
            Some(actor.csrf.as_str()),
            StatusCode::FORBIDDEN,
        ),
        (
            other,
            "http://localhost:5173",
            Some(actor.csrf.as_str()),
            StatusCode::FORBIDDEN,
        ),
        (
            school,
            "http://localhost:5173",
            Some(actor.csrf.as_str()),
            StatusCode::OK,
        ),
    ] {
        let mut request = Request::builder()
            .method("PATCH")
            .uri(format!("/api/v1/schools/{target}/hot-ranking/settings"))
            .header("Cookie", format!("linjian_session={token}"))
            .header("Origin", origin)
            .header("Content-Type", "application/vnd.api+json");
        if let Some(csrf) = csrf {
            request = request.header("X-CSRF-Token", csrf);
        }
        let response = router
            .clone()
            .oneshot(
                request
                    .body(Body::from(
                        json!({"data":{"type":"hot-ranking-settings","attributes":config}})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        let actual = response.status();
        let body = to_bytes(response.into_body(), 100_000).await.unwrap();
        assert_eq!(actual, status, "{}", String::from_utf8_lossy(&body));
    }
    let preview = || {
        AdminCommand::Preview(
            Preview {
                period: Period::Month,
                at: None,
                settings: Some(config.clone()),
                recommendation: None,
                recommendation_id: None,
            },
            true,
        )
    };
    app.community
        .hot_posts
        .manage_hot_ranking(&actor, school, preview())
        .await
        .unwrap();
    sqlx::query("INSERT INTO school_member_authorizations(school_id, account_id, revision, updated_by) VALUES ($1,$2,1,$3)")
        .bind(school).bind(manager).bind(root).execute(&pool).await.unwrap();
    for denied in ["operation.hot-ranking.read", "operation.hot-ranking.manage"] {
        sqlx::query("INSERT INTO school_member_permission_overrides(school_id, account_id, permission_key, effect, updated_by) VALUES ($1,$2,$3,'deny',$4)")
            .bind(school).bind(manager).bind(denied).bind(root).execute(&pool).await.unwrap();
        assert!(matches!(
            app.community
                .hot_posts
                .manage_hot_ranking(&actor, school, preview())
                .await,
            Err(Error::Forbidden)
        ));
        assert!(matches!(
            app.community
                .hot_posts
                .manage_hot_ranking(
                    &actor,
                    school,
                    AdminCommand::SaveSettings(Settings {
                        revision: 1,
                        ..config.clone()
                    })
                )
                .await,
            Err(Error::Forbidden)
        ));
        let read = app
            .community
            .hot_posts
            .manage_hot_ranking(&actor, school, AdminCommand::Settings)
            .await;
        assert_eq!(read.is_ok(), denied.ends_with(".manage"));
        sqlx::query("DELETE FROM school_member_permission_overrides WHERE school_id=$1 AND account_id=$2 AND permission_key=$3")
            .bind(school).bind(manager).bind(denied).execute(&pool).await.unwrap();
    }

    let now: DateTime<Utc> = sqlx::query_scalar("SELECT now()")
        .fetch_one(&pool)
        .await
        .unwrap();
    let recent = Uuid::now_v7();
    let old = Uuid::now_v7();
    let second = Uuid::now_v7();
    let third = Uuid::now_v7();
    post_at(&pool, &actor, school, recent, now - Duration::hours(1)).await;
    comments(&pool, &actor, school, recent, 2).await;
    for _ in 0..3 {
        let popular = Uuid::now_v7();
        post_at(&pool, &actor, school, popular, now - Duration::days(3)).await;
        comments(&pool, &actor, school, popular, 50).await;
    }
    for post in [old, second, third] {
        post_at(&pool, &actor, school, post, now - Duration::days(10)).await;
    }
    comments(&pool, &actor, school, old, 50).await;
    let month = app
        .community
        .hot_posts
        .display_hot_posts(&actor, school, PeriodRequest::Default, None)
        .await
        .unwrap();
    assert_eq!(
        month.meta.window_end - month.meta.window_start,
        Duration::days(30)
    );
    assert!(month.items.iter().any(|item| item.id == recent));
    let week = app
        .community
        .hot_posts
        .hot_posts(&actor, school, HotPostsQuery::default())
        .await
        .unwrap();
    assert!(week.meta.display.is_none());
    assert!(week.items.iter().all(|item| item.id != old));
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();

    let draft = |post_id| RecommendationInput {
        period: Period::Week,
        post_id,
        starts_at: None,
        ends_at: now + Duration::days(1),
        priority: 1,
        reason: "校园活动".into(),
        revision: None,
    };
    let first = app
        .community
        .hot_posts
        .manage_hot_ranking(&actor, school, AdminCommand::Save(None, draft(old)))
        .await
        .unwrap();
    let list_query = || {
        AdminCommand::List(RecommendationQuery {
            period: Period::Week,
            status: None,
            page: None,
        })
    };
    let records = app
        .community
        .hot_posts
        .manage_hot_ranking(&actor, school, list_query())
        .await
        .unwrap();
    assert_eq!(records["items"][0]["post_excerpt"], "正文");
    let (second_result, third_result) = tokio::join!(
        app.community.hot_posts.manage_hot_ranking(
            &actor,
            school,
            AdminCommand::Save(None, draft(second))
        ),
        app.community.hot_posts.manage_hot_ranking(
            &actor,
            school,
            AdminCommand::Save(None, draft(third))
        )
    );
    assert!(matches!(
        (&second_result, &third_result),
        (Ok(_), Err(Error::HotRankingConflict(_))) | (Err(Error::HotRankingConflict(_)), Ok(_))
    ));
    let week = app
        .community
        .hot_posts
        .hot_posts(&actor, school, HotPostsQuery::default())
        .await
        .unwrap();
    assert_eq!(week.items[0].id, old);
    assert_eq!(week.items[0].comment_count, 50);
    assert_eq!(week.items[2].id, recent);
    let selected = second_result.or(third_result).unwrap();
    let selected_id = selected["id"].as_str().unwrap().parse().unwrap();
    let selected_post = selected["post_id"].as_str().unwrap().parse().unwrap();
    let selected_revision = selected["revision"].as_i64().unwrap();
    let edited = app
        .community
        .hot_posts
        .manage_hot_ranking(
            &actor,
            school,
            AdminCommand::Save(
                Some(selected_id),
                RecommendationInput {
                    starts_at: Some(selected["starts_at"].as_str().unwrap().parse().unwrap()),
                    reason: "更新推荐理由".into(),
                    revision: Some(selected_revision),
                    ..draft(selected_post)
                },
            ),
        )
        .await
        .unwrap();
    assert!(matches!(
        app.community
            .hot_posts
            .manage_hot_ranking(
                &actor,
                school,
                AdminCommand::SaveSettings(Settings {
                    revision: 1,
                    week_limit: 2,
                    ..config.clone()
                })
            )
            .await,
        Err(Error::HotRankingConflict(_))
    ));
    assert_eq!(
        outbox,
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap()
    );
    let withdrawn = app
        .community
        .hot_posts
        .manage_hot_ranking(
            &actor,
            school,
            AdminCommand::Withdraw(selected_id, edited["revision"].as_i64().unwrap()),
        )
        .await
        .unwrap();
    assert_eq!(withdrawn["termination"], "withdrawn");

    sqlx::query("UPDATE posts SET admin_author_only=true WHERE id=$1")
        .bind(old)
        .execute(&pool)
        .await
        .unwrap();
    let records = app
        .community
        .hot_posts
        .manage_hot_ranking(&actor, school, list_query())
        .await
        .unwrap();
    let hidden = records["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["post_id"] == old.to_string())
        .unwrap();
    assert!(hidden["post_excerpt"].is_null());
    assert_eq!(
        sqlx::query_scalar::<_, String>(
            "SELECT termination FROM school_hot_recommendations WHERE id=$1"
        )
        .bind(Uuid::parse_str(first["id"].as_str().unwrap()).unwrap())
        .fetch_one(&pool)
        .await
        .unwrap(),
        "post_unavailable"
    );
    sqlx::query("UPDATE posts SET admin_author_only=false WHERE id=$1")
        .bind(old)
        .execute(&pool)
        .await
        .unwrap();
    let week = app
        .community
        .hot_posts
        .hot_posts(&actor, school, HotPostsQuery::default())
        .await
        .unwrap();
    assert!(week.items.iter().all(|item| item.id != old));
    app.community
        .hot_posts
        .manage_hot_ranking(
            &actor,
            school,
            AdminCommand::SaveSettings(Settings {
                revision: 1,
                week_enabled: false,
                ..config
            }),
        )
        .await
        .unwrap();
    let legacy = app
        .community
        .hot_posts
        .hot_posts(&actor, school, HotPostsQuery::default())
        .await
        .unwrap();
    assert!(legacy.items.is_empty());
    assert_eq!(legacy.meta.limit, 10);
    assert_eq!(
        legacy.meta.window_end - legacy.meta.window_start,
        Duration::days(7)
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn hot_posts_ranking_scope_counts_protocol_and_no_side_effects() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let name = format!("forum_hot_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &name).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, actor) = IdentityRepository(app.pool.clone())
        .session(
            root,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school: Uuid = app
        .schools
        .create(
            &actor,
            "热榜学校",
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
    let other: Uuid = app
        .schools
        .create(
            &actor,
            "其他学校",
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
    let user = app
        .managed_accounts
        .bootstrap("reader", "成员", "test-password-at-least-12", false)
        .await
        .unwrap();
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'读者') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile ON CONFLICT DO NOTHING")
        .bind(user)
        .execute(&pool)
        .await
        .unwrap();
    app.grant(&actor, school, user, "member").await.unwrap();
    phone_bindings_tests::verify_fixture_phone(&pool, user).await;
    let (token, member) = IdentityRepository(app.pool.clone())
        .session(user, SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert!(
        app.community
            .hot_posts
            .hot_posts(&member, school, HotPostsQuery::default())
            .await
            .unwrap()
            .items
            .is_empty()
    );
    assert!(matches!(
        app.community
            .hot_posts
            .hot_posts(&member, other, HotPostsQuery::default())
            .await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        app.community
            .hot_posts
            .hot_posts(&member, school, HotPostsQuery { limit: 0 })
            .await,
        Err(Error::Invalid(_))
    ));

    let time: DateTime<Utc> = sqlx::query_scalar("SELECT now()")
        .fetch_one(&pool)
        .await
        .unwrap();
    let fresh = Uuid::from_u128(1);
    let tie = Uuid::from_u128(2);
    let lower_boundary = Uuid::from_u128(3);
    let expired = Uuid::from_u128(4);
    let future = Uuid::from_u128(5);
    let low = Uuid::from_u128(6);
    let aggregate = Uuid::from_u128(7);
    for (post, published) in [
        (fresh, time),
        (tie, time),
        (lower_boundary, time - Duration::days(7)),
        (
            expired,
            time - Duration::days(7) - Duration::microseconds(1),
        ),
        (future, time + Duration::microseconds(1)),
        (low, time),
        (aggregate, time - Duration::hours(1)),
    ] {
        post_at(&pool, &actor, school, post, published).await;
        comments(
            &pool,
            &actor,
            school,
            post,
            if post == low {
                1
            } else if post == aggregate {
                3
            } else {
                2
            },
        )
        .await;
    }
    sqlx::query(
        "INSERT INTO post_reactions VALUES($1,$2,$3,'like'),($1,$2,$4,'like'),($1,$2,$3,'collect')",
    )
    .bind(school)
    .bind(aggregate)
    .bind(root)
    .bind(user)
    .execute(&pool)
    .await
    .unwrap();
    for (audit, visibility, deleted) in [
        ("pending", "visible", false),
        ("rejected", "visible", false),
        ("approved", "hidden", false),
        ("approved", "visible", true),
    ] {
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status,visibility,deleted) VALUES($1,$2,$3,$4,'不计数',$5,$6,$7)")
            .bind(Uuid::new_v4()).bind(school).bind(aggregate).bind(user).bind(audit).bind(visibility).bind(deleted).execute(&pool).await.unwrap();
    }
    let ranked = ranking_at(&pool, school, time, 20).await;
    assert_eq!(
        ranked.iter().map(|row| row.0).collect::<Vec<_>>(),
        vec![aggregate, fresh, tie, lower_boundary]
    );
    assert_eq!((ranked[0].6, ranked[0].7), (2, 3));
    assert_eq!(
        ranked.iter().map(|row| row.2).collect::<Vec<_>>(),
        vec![1, 2, 3, 4]
    );
    assert_eq!(ranking_at(&pool, school, time, 1).await[0].0, aggregate);
    assert!(ranking_at(&pool, other, time, 20).await.is_empty());
    for _ in 0..20 {
        let post = Uuid::new_v4();
        post_at(&pool, &actor, school, post, time).await;
    }
    assert_eq!(ranking_at(&pool, school, time, 1).await[0].0, aggregate);
    for _ in 0..2 {
        app.community
            .interaction
            .react(&member, school, low, "like", true)
            .await
            .unwrap();
    }
    let threshold = ranking_at(&pool, school, time, 20).await;
    assert_eq!(threshold.iter().find(|row| row.0 == low).unwrap().6, 1);
    app.community
        .interaction
        .react(&member, school, low, "like", false)
        .await
        .unwrap();
    assert!(
        !ranking_at(&pool, school, time, 20)
            .await
            .iter()
            .any(|row| row.0 == low)
    );
    for (audit, visibility) in [
        ("pending", "visible"),
        ("rejected", "visible"),
        ("approved", "hidden"),
        ("approved", "offline"),
        ("approved", "deleted"),
    ] {
        let post = Uuid::new_v4();
        post_at(&pool, &actor, school, post, time).await;
        comments(&pool, &actor, school, post, 20).await;
        sqlx::query("UPDATE posts SET audit_status=$2,visibility=$3 WHERE id=$1")
            .bind(post)
            .bind(audit)
            .bind(visibility)
            .execute(&pool)
            .await
            .unwrap();
    }
    sqlx::query("UPDATE posts SET is_top=true,sort_order=999 WHERE id=$1")
        .bind(tie)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        ranking_at(&pool, school, time, 20)
            .await
            .iter()
            .map(|row| row.0)
            .collect::<Vec<_>>(),
        vec![aggregate, fresh, tie, lower_boundary]
    );
    let before: Value =
        sqlx::query_scalar("SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM posts p")
            .fetch_one(&pool)
            .await
            .unwrap();
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    let notices: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications")
        .fetch_one(&pool)
        .await
        .unwrap();
    let result = app
        .community
        .hot_posts
        .hot_posts(&member, school, HotPostsQuery::default())
        .await
        .unwrap();
    assert_eq!(result.items[0].id, aggregate);
    assert_eq!(result.meta.ranked_at, result.meta.validated_at);
    assert_eq!(
        result.meta.window_end - result.meta.window_start,
        Duration::days(7)
    );
    assert_eq!(
        before,
        sqlx::query_scalar::<_, Value>("SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM posts p")
            .fetch_one(&pool)
            .await
            .unwrap()
    );
    assert_eq!(
        outbox,
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox")
            .fetch_one(&pool)
            .await
            .unwrap()
    );
    assert_eq!(
        notices,
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM notifications")
            .fetch_one(&pool)
            .await
            .unwrap()
    );

    let router = linjian_api::http::app_router(app.clone());
    for (query, expected) in [
        ("", StatusCode::OK),
        ("?limit=1", StatusCode::OK),
        ("?limit=20", StatusCode::OK),
        ("?limit=0", StatusCode::UNPROCESSABLE_ENTITY),
        ("?limit=21", StatusCode::UNPROCESSABLE_ENTITY),
        ("?limit=-1", StatusCode::BAD_REQUEST),
        ("?limit=1.5", StatusCode::BAD_REQUEST),
        ("?limit=no", StatusCode::BAD_REQUEST),
        ("?limit=1&limit=2", StatusCode::BAD_REQUEST),
        ("?sort=browse", StatusCode::BAD_REQUEST),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/schools/{school}/hot-posts{query}"))
                    .header("Authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), expected, "{query}");
        assert_eq!(
            response.headers()["content-type"],
            "application/vnd.api+json"
        );
        assert_eq!(response.headers()["cache-control"], "private, no-store");
        let document: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap()).unwrap();
        if expected == StatusCode::OK {
            assert_eq!(document["data"][0]["type"], "hot-posts");
            assert_eq!(
                document["data"][0]["attributes"].as_object().unwrap().len(),
                5
            );
            assert!(document["meta"].get("page").is_none());
        } else {
            assert!(document["errors"].is_array());
        }
    }
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/schools/{school}/hot-posts"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(response.headers()["cache-control"], "private, no-store");
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/schools/{other}/hot-posts"))
                .header("Authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    comments(&pool, &actor, school, aggregate, 1).await;
    let cached = app
        .community
        .hot_posts
        .hot_posts(&member, school, HotPostsQuery { limit: 1 })
        .await
        .unwrap();
    assert_eq!(cached.meta.ranked_at, result.meta.ranked_at);
    assert_eq!(cached.items[0].id, aggregate);
    assert_eq!(
        cached.items[0].comment_count,
        result.items[0].comment_count + 1
    );
    sqlx::query(
        "INSERT INTO post_content_preferences(school_id,account_id,post_id) VALUES($1,$2,$3)",
    )
    .bind(school)
    .bind(member.id)
    .bind(aggregate)
    .execute(&pool)
    .await
    .unwrap();
    let filtered = app
        .community
        .hot_posts
        .hot_posts(&member, school, HotPostsQuery { limit: 1 })
        .await
        .unwrap();
    assert_eq!(filtered.meta.ranked_at, result.meta.ranked_at);
    assert_eq!(filtered.items[0].rank, 2);
    assert_ne!(filtered.items[0].id, aggregate);
    let unfiltered = app
        .community
        .hot_posts
        .hot_posts(&actor, school, HotPostsQuery { limit: 1 })
        .await
        .unwrap();
    assert_eq!(unfiltered.items[0].id, aggregate);
    sqlx::query("UPDATE posts SET visibility='hidden' WHERE id=$1")
        .bind(aggregate)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        !app.community
            .hot_posts
            .hot_posts(&actor, school, HotPostsQuery::default())
            .await
            .unwrap()
            .items
            .iter()
            .any(|item| item.id == aggregate)
    );
    sqlx::query("UPDATE schools SET config=jsonb_set(config,'{post_audit_mode}','\"auto\"'),revision=revision+1 WHERE id=$1")
        .bind(school).execute(&pool).await.unwrap();
    let seed = app.post_seeds.preview(&actor, school, serde_json::from_value(json!({
        "name":"热榜种子时间验证", "authors":[{"key":"author","nickname":"校园作者","avatar_id":2}],
        "rows":[
            {"author_key":"author","title":"近期展示种子帖","content":"正文","tags":[],"display_published_at":time-Duration::hours(2)},
            {"author_key":"author","title":"窗口外种子帖","content":"正文","tags":[],"display_published_at":time-Duration::days(10)}
        ]
    })).unwrap()).await.unwrap();
    let batch: Uuid = seed["id"].as_str().unwrap().parse().unwrap();
    app.post_seeds
        .commit(
            &actor,
            school,
            batch,
            linjian_api::community::domain::post_seed::CommitInput {
                revision: seed["revision"].as_i64().unwrap(),
                digest: seed["preview_digest"].as_str().unwrap().into(),
                idempotency_key: Uuid::new_v4(),
            },
        )
        .await
        .unwrap();
    let seeded: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT id,title FROM posts WHERE seed_batch_id=$1 ORDER BY display_published_at DESC",
    )
    .bind(batch)
    .fetch_all(&pool)
    .await
    .unwrap();
    for (post, _) in &seeded {
        comments(&pool, &actor, school, *post, 2).await;
    }
    let seed_ranking = app
        .community
        .hot_posts
        .hot_posts(&member, school, HotPostsQuery::default())
        .await
        .unwrap();
    assert!(seed_ranking.items.iter().any(|item| item.id == seeded[0].0));
    assert!(!seed_ranking.items.iter().any(|item| item.id == seeded[1].0));
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        app.community
            .hot_posts
            .hot_posts(&actor, school, HotPostsQuery::default())
            .await,
        Err(Error::SchoolUnavailable)
    ));
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
