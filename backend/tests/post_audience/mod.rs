use crate::{Body, Request, ServiceExt, StatusCode, to_bytes};
use crate::{
    PgPool, SchoolFixtures, Uuid, Value, approve_post, bootstrap, database, isolated, json,
    phone_bindings_tests,
};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Actor, Error, Page, SessionKind},
    community::domain::{
        CommentInput, PostAudience, PostInput, SetPostAudience,
        post_management::SetAdminAuthorOnlyInput,
    },
};

fn input(audience: Option<&str>, revision: Option<i64>, content: &str) -> PostInput {
    let mut value =
        json!({"title":"","content":content,"image_asset_ids":[],"tags":[],"revision":revision});
    if let Some(audience) = audience {
        value["audience"] = json!(audience);
    }
    serde_json::from_value(value).unwrap()
}
fn command(post: Uuid, revision: i64, audience: PostAudience) -> SetPostAudience {
    SetPostAudience {
        id: post,
        revision,
        audience,
    }
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn audience_enforces_reads_interactions_versions_governance_and_source_retirement() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated URL required"),
    )
    .await
    .unwrap();
    let name = format!("forum_audience_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &name).await;
    database::migrate(&pool).await.unwrap();
    let media_root = std::env::temp_dir().join(&name);
    let files = linjian_api::media::south::adapter::filesystem::Files::open(
        linjian_api::media::config::Config::local(media_root.clone()),
    )
    .unwrap();
    let app = bootstrap::build_application(
        pool.clone(),
        bootstrap::Options {
            files,
            ..bootstrap::Options::local()
        },
    );
    let root = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (_, manager) = IdentityRepository(app.pool.clone())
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
            &manager,
            "范围校",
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
            &manager,
            "异校",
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
    let mut members: Vec<Actor> = Vec::new();
    for (login, member_school) in [("author", school), ("reader", school), ("outsider", other)] {
        let account = app
            .managed_accounts
            .bootstrap(login, login, "test-password-at-least-12", false)
            .await
            .unwrap();
        sqlx::query("WITH u AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,$2) RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM u").bind(account).bind(login).execute(&pool).await.unwrap();
        app.grant(&manager, member_school, account, "member")
            .await
            .unwrap();
        phone_bindings_tests::verify_fixture_phone(&pool, account).await;
        members.push(
            IdentityRepository(app.pool.clone())
                .session(account, SessionKind::Miniapp, None)
                .await
                .unwrap()
                .1,
        );
    }
    let author = &members[0];
    let reader = &members[1];
    let outsider = &members[2];
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2, 2)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let image = app
        .media
        .put(
            author,
            school,
            "post_image",
            png.into_inner(),
            Uuid::new_v4(),
        )
        .await
        .unwrap();
    let asset: Uuid = image["id"].as_str().unwrap().parse().unwrap();
    let mut private_input = input(Some("author_only"), None, "私密正文");
    private_input.image_asset_ids.push(asset);
    let created = app
        .community
        .post_commands
        .post(author, school, None, private_input)
        .await
        .unwrap();
    let post: Uuid = created["id"].as_str().unwrap().parse().unwrap();
    for viewer in [author, reader, &manager] {
        for mine in [false, true] {
            crate::assert_summary_equivalent(
                &app,
                viewer,
                school,
                Page {
                    mine: Some(mine),
                    ..Default::default()
                },
            )
            .await;
        }
    }
    assert_eq!(created["audience"], "author_only");
    assert!(app.media.get(author, school, asset).await.is_ok());
    assert!(matches!(
        app.media.get(reader, school, asset).await,
        Err(Error::NotFound)
    ));
    assert!(matches!(
        app.community
            .cases
            .case(
                reader,
                school,
                serde_json::from_value(json!({
                    "kind": "report", "post_id": post, "content": "不可举报私密目标"
                }))
                .unwrap(),
            )
            .await,
        Err(Error::NotFound)
    ));
    assert!(app.media.get(&manager, school, asset).await.is_ok());
    sqlx::query("WITH u AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'后台的小程序身份') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM u").bind(root).execute(&pool).await.unwrap();
    app.grant(&manager, school, root, "member").await.unwrap();
    let (_, mini_manager) = IdentityRepository(app.pool.clone())
        .session(root, SessionKind::Miniapp, None)
        .await
        .unwrap();
    assert!(matches!(
        app.community
            .posts
            .detail(&mini_manager, school, post)
            .await,
        Err(Error::NotFound)
    ));
    assert!(matches!(
        app.media.get(&mini_manager, school, asset).await,
        Err(Error::NotFound)
    ));
    let (token, _) = IdentityRepository(app.pool.clone())
        .session(author.id, SessionKind::Miniapp, None)
        .await
        .unwrap();
    let router = linjian_api::http::app_router(app.clone());
    let response=router.clone().oneshot(Request::builder().method("PATCH").uri(format!("/api/v1/schools/{school}/posts/{post}/audience")).header("authorization",format!("Bearer {token}")).header("content-type","application/vnd.api+json").body(Body::from(json!({"data":{"type":"post-audience-settings","id":post,"attributes":{"audience":"author_only","revision":created["revision"]}}}).to_string())).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap()).unwrap();
    assert_eq!(body["data"]["attributes"]["audience"], "author_only");
    let wrong=router.oneshot(Request::builder().method("PATCH").uri(format!("/api/v1/schools/{school}/posts/{post}/audience")).header("authorization",format!("Bearer {token}")).header("content-type","application/vnd.api+json").body(Body::from(json!({"data":{"type":"post-audience-settings","id":Uuid::new_v4(),"attributes":{"audience":"public","revision":created["revision"]}}}).to_string())).unwrap()).await.unwrap();
    assert_eq!(wrong.status(), StatusCode::UNPROCESSABLE_ENTITY);

    let approved = approve_post(&pool, &manager, post).await;
    assert!(matches!(
        app.community.posts.detail(reader, school, post).await,
        Err(Error::NotFound)
    ));
    assert!(
        app.community
            .posts
            .detail(outsider, school, post)
            .await
            .is_err()
    );
    assert!(
        app.community
            .posts
            .detail(&manager, school, post)
            .await
            .is_ok()
    );
    assert!(
        app.community
            .posts
            .posts(author, school, Page::default())
            .await
            .unwrap()
            .is_empty()
    );
    assert!(
        app.community
            .posts
            .posts(&manager, school, Page::default())
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        app.community
            .posts
            .posts(
                author,
                school,
                Page {
                    mine: Some(true),
                    ..Default::default()
                }
            )
            .await
            .unwrap()
            .len(),
        1
    );
    let state = app
        .community
        .interaction
        .interaction_state(author, school, post)
        .await
        .unwrap();
    assert!(!state.can_interact && !state.can_share);
    assert!(
        app.community
            .interaction
            .react(author, school, post, "like", true)
            .await
            .is_err()
    );
    assert!(
        app.community
            .comments
            .comment(
                author,
                school,
                post,
                CommentInput {
                    content: "不允许评论".into(),
                    parent_id: None
                }
            )
            .await
            .is_err()
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox WHERE post_id=$1")
            .bind(post)
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    let revision = approved["revision"].as_i64().unwrap();
    let mut legacy_edit = input(None, Some(revision), "旧客户端编辑");
    legacy_edit.image_asset_ids.push(asset);
    let kept = app
        .community
        .post_commands
        .post(author, school, Some(post), legacy_edit)
        .await
        .unwrap();
    assert_eq!(kept["audience"], "author_only");
    let approved = approve_post(&pool, &manager, post).await;
    let rev = approved["revision"].as_i64().unwrap();
    let restored = app
        .community
        .post_commands
        .set_audience(
            author,
            school,
            post,
            command(post, rev, PostAudience::Public),
        )
        .await
        .unwrap();
    let rev = restored["revision"].as_i64().unwrap();
    assert!(
        app.community
            .posts
            .detail(reader, school, post)
            .await
            .is_ok()
    );
    assert_eq!(restored["content_revision"], approved["content_revision"]);
    assert_eq!(
        restored["display_published_at"],
        approved["display_published_at"]
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox WHERE post_id=$1")
            .bind(post)
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    assert!(matches!(
        app.community
            .post_commands
            .set_audience(
                reader,
                school,
                post,
                command(post, rev, PostAudience::AuthorOnly)
            )
            .await,
        Err(Error::Forbidden)
    ));
    let unchanged = app
        .community
        .post_commands
        .set_audience(
            author,
            school,
            post,
            command(post, rev, PostAudience::Public),
        )
        .await
        .unwrap();
    assert_eq!(unchanged["revision"], rev);
    // A normal public content edit creates an intent, then narrowing cancels it atomically.
    let mut public_edit = input(None, Some(rev), "新的公开正文");
    public_edit.image_asset_ids.push(asset);
    let edited = app
        .community
        .post_commands
        .post(author, school, Some(post), public_edit)
        .await
        .unwrap();
    let _ = edited;
    let approved = approve_post(&pool, &manager, post).await;
    app.community
        .interaction
        .react(reader, school, post, "collect", true)
        .await
        .unwrap();
    let comment = app
        .community
        .comments
        .comment(
            reader,
            school,
            post,
            CommentInput {
                content: "历史评论".into(),
                parent_id: None,
            },
        )
        .await
        .unwrap();
    let comment_id: Uuid = comment["id"].as_str().unwrap().parse().unwrap();
    let rev = approved["revision"].as_i64().unwrap();
    let restriction = |revision, admin_author_only| SetAdminAuthorOnlyInput {
        id: post,
        revision,
        admin_author_only,
    };
    assert!(matches!(
        app.community
            .post_management
            .management_author_only(reader, school, post, restriction(rev, true))
            .await,
        Err(Error::Forbidden)
    ));
    let restricted = app
        .community
        .post_management
        .management_author_only(&manager, school, post, restriction(rev, true))
        .await
        .unwrap();
    assert!(restricted.admin_author_only);
    assert_eq!(restricted.post.revision, rev + 1);
    assert_eq!(
        restricted.post.content_revision,
        approved["content_revision"].as_i64().unwrap()
    );
    let repeated = app
        .community
        .post_management
        .management_author_only(&manager, school, post, restriction(rev, true))
        .await
        .unwrap();
    assert_eq!(repeated.post.revision, restricted.post.revision);
    assert!(matches!(
        app.community
            .post_management
            .management_author_only(&manager, school, post, restriction(rev, false))
            .await,
        Err(Error::Conflict)
    ));
    for viewer in [reader, &manager] {
        assert!(matches!(
            app.community.posts.detail(viewer, school, post).await,
            Err(Error::PostAdminHidden)
        ));
        assert!(
            app.community
                .posts
                .posts(viewer, school, Page::default())
                .await
                .unwrap()
                .is_empty()
        );
        assert!(
            app.community
                .interaction
                .interaction_state(viewer, school, post)
                .await
                .is_err()
        );
        assert!(
            app.community
                .comments
                .comment_context(viewer, school, post, comment_id)
                .await
                .is_err()
        );
        assert!(app.media.get(viewer, school, asset).await.is_err());
    }
    assert!(
        app.media
            .review_image(&manager, school, asset)
            .await
            .is_ok()
    );
    assert!(app.media.review_image(reader, school, asset).await.is_err());
    let owner_detail = app
        .community
        .posts
        .detail(author, school, post)
        .await
        .unwrap();
    assert_eq!(owner_detail["admin_author_only"], true);
    assert_eq!(owner_detail["audience"], "public");
    assert!(app.media.get(author, school, asset).await.is_ok());
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM audit_events WHERE object_id=$1 AND action='post.author_only'"
        )
        .bind(post)
        .fetch_one(&pool)
        .await
        .unwrap(),
        1
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM forum_outbox WHERE post_id=$1 AND delivery_state<>'cancelled'"
        )
        .bind(post)
        .fetch_one(&pool)
        .await
        .unwrap(),
        0
    );
    let unrestricted = app
        .community
        .post_management
        .management_author_only(
            &manager,
            school,
            post,
            restriction(restricted.post.revision, false),
        )
        .await
        .unwrap();
    assert!(!unrestricted.admin_author_only);
    assert!(
        app.community
            .posts
            .detail(reader, school, post)
            .await
            .is_ok()
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM forum_outbox WHERE post_id=$1 AND delivery_state<>'cancelled'"
        )
        .bind(post)
        .fetch_one(&pool)
        .await
        .unwrap(),
        0
    );
    let rev = unrestricted.post.revision;
    let (one, two) = tokio::join!(
        app.community.post_commands.set_audience(
            author,
            school,
            post,
            command(post, rev, PostAudience::AuthorOnly)
        ),
        app.community.post_commands.set_audience(
            author,
            school,
            post,
            command(post, rev, PostAudience::AuthorOnly)
        )
    );
    assert!(one.is_ok() ^ two.is_ok());
    assert!(matches!(
        one.as_ref().err().or(two.as_ref().err()),
        Some(Error::Conflict)
    ));
    let private = one.or(two).unwrap();
    assert_eq!(private["revision"], rev + 1);
    assert!(
        app.community
            .posts
            .posts(
                reader,
                school,
                Page {
                    kind: Some("collect".into()),
                    ..Default::default()
                }
            )
            .await
            .unwrap()
            .is_empty()
    );
    assert!(
        app.community
            .comments
            .comment_context(reader, school, post, comment_id)
            .await
            .is_err()
    );
    assert!(
        app.community
            .comments
            .comment_threads(author, school, post, Page::default())
            .await
            .is_ok()
    );
    assert!(
        app.community
            .interaction
            .react(reader, school, post, "collect", false)
            .await
            .is_ok()
    );
    let events: Vec<Value> =
        sqlx::query_scalar("SELECT to_jsonb(o) FROM forum_outbox o WHERE post_id=$1")
            .bind(post)
            .fetch_all(&pool)
            .await
            .unwrap();
    assert!(!events.is_empty());
    assert!(events.iter().all(|v| v["delivery_state"] == "cancelled"));
    assert!(
        !sqlx::query_scalar::<_, bool>(
            "SELECT available FROM forum_source_versions WHERE post_id=$1"
        )
        .bind(post)
        .fetch_one(&pool)
        .await
        .unwrap()
    );
    for event in events {
        let id: Uuid = event["id"].as_str().unwrap().parse().unwrap();
        assert!(
            !sqlx::query_scalar::<_, bool>("SELECT forum_publication_is_current($1)")
                .bind(id)
                .fetch_one(&pool)
                .await
                .unwrap()
        );
    }
    // Expanding a pending/hidden post never changes its governance state.
    let revision = private["revision"].as_i64().unwrap();
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("UPDATE posts SET visibility='hidden',revision=revision+1 WHERE id=$1")
        .bind(post)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let expanded = app
        .community
        .post_commands
        .set_audience(
            author,
            school,
            post,
            command(post, revision + 1, PostAudience::Public),
        )
        .await
        .unwrap();
    assert_eq!(expanded["visibility"], "hidden");
    assert!(matches!(
        app.community.posts.detail(reader, school, post).await,
        Err(Error::NotFound)
    ));
    assert!(matches!(
        app.community
            .post_commands
            .set_audience(
                author,
                school,
                post,
                command(post, revision, PostAudience::AuthorOnly)
            )
            .await,
        Err(Error::Conflict)
    ));
    // Losing phone verification must not prevent tightening, but still blocks expansion.
    sqlx::query("DELETE FROM miniapp_phone_bindings WHERE account_id=$1")
        .bind(author.id)
        .execute(&pool)
        .await
        .unwrap();
    let narrowed = app
        .community
        .post_commands
        .set_audience(
            author,
            school,
            post,
            command(
                post,
                expanded["revision"].as_i64().unwrap(),
                PostAudience::AuthorOnly,
            ),
        )
        .await
        .unwrap();
    assert!(matches!(
        app.community
            .post_commands
            .set_audience(
                author,
                school,
                post,
                command(
                    post,
                    narrowed["revision"].as_i64().unwrap(),
                    PostAudience::Public
                )
            )
            .await,
        Err(Error::Phone("phone_verification_required"))
    ));
    std::fs::remove_dir_all(media_root).unwrap();
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn audience_retires_preparations_and_claims_without_waiting_for_in_flight_network() {
    use linjian_api::{
        content_publication::{
            domain::{Failure, Link, Preparation},
            north::local::worker::Worker as PreparationWorker,
            south::port::{MiniappLinkProvider, PreparationStore},
        },
        outbox::{
            north::local::delivery_worker::Worker,
            south::{
                adapter::postgres::Repository as DeliveryStore,
                port::{Delivery, DeliveryResult, OutboxStore, ReceiptResult, SourceTransport},
            },
        },
    };
    struct NoLink;
    impl MiniappLinkProvider for NoLink {
        async fn generate(&self, _: &Preparation) -> Result<Link, Failure> {
            panic!("web content never needs a link provider");
        }
    }
    struct InFlight {
        started: tokio::sync::Notify,
        finish: tokio::sync::Notify,
        fail: bool,
    }
    impl SourceTransport for InFlight {
        async fn deliver(&self, _: &Delivery) -> DeliveryResult {
            self.started.notify_one();
            self.finish.notified().await;
            if self.fail {
                return Err((
                    linjian_api::source_access::domain::Fault("network_error"),
                    0,
                ));
            }
            Ok(ReceiptResult {
                id: Uuid::new_v4(),
                status: "received".into(),
                summary: json!({}),
            })
        }
    }
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated URL required"),
    )
    .await
    .unwrap();
    let name = format!("forum_audience_source_{}", Uuid::new_v4().simple());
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
            "来源范围校",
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
    let (connection, source) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO source_connections(id,name,source_id,origin,key_id,checked_at) VALUES($1,'test',$2,'https://keeper.example.com','test-key',now())").bind(connection).bind(source).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO source_connection_versions(id,connection_id,revision,source_id,origin) VALUES($1,$2,1,$3,'https://keeper.example.com')").bind(Uuid::new_v4()).bind(connection).bind(source).execute(&pool).await.unwrap();
    sqlx::query("UPDATE source_active_configuration SET connection_id=$1")
        .bind(connection)
        .execute(&pool)
        .await
        .unwrap();
    linjian_api::source_access::south::adapter::postgres::Repository(pool.clone())
        .bind(
            &actor,
            school,
            connection,
            linjian_api::source_access::north::local::BindingInput {
                route_id: "audience-route".into(),
                active: true,
            },
            0,
            1,
        )
        .await
        .unwrap();
    let preparation_store =
        linjian_api::content_publication::south::adapter::postgres::Repository(pool.clone());
    let preparation = PreparationWorker::new(preparation_store.clone());
    let store = DeliveryStore(pool.clone());
    for stage in [
        "preparing",
        "generating",
        "ready",
        "leased",
        "network",
        "network_failure",
        "accepted",
    ] {
        let created = app
            .community
            .post_commands
            .post(
                &actor,
                school,
                None,
                input(None, None, &format!("来源范围测试 {stage}")),
            )
            .await
            .unwrap();
        let post: Uuid = created["id"].as_str().unwrap().parse().unwrap();
        let approved = approve_post(&pool, &actor, post).await;
        let revision = approved["revision"].as_i64().unwrap();
        let event: Uuid = sqlx::query_scalar("SELECT id FROM forum_outbox WHERE post_id=$1")
            .bind(post)
            .fetch_one(&pool)
            .await
            .unwrap();
        let mut generation = None;
        let mut delivery = None;
        if stage == "generating" {
            generation = preparation_store.claim().await.unwrap();
            assert!(generation.is_some());
        }
        if matches!(
            stage,
            "ready" | "leased" | "network" | "network_failure" | "accepted"
        ) {
            assert!(preparation.run_with(&NoLink).await.unwrap());
        }
        if matches!(stage, "leased" | "accepted") {
            delivery = store.claim().await.unwrap();
            assert!(
                store
                    .ready_to_send(delivery.as_ref().unwrap())
                    .await
                    .unwrap()
            );
        }
        if stage == "accepted" {
            store
                .finish(
                    delivery.as_ref().unwrap(),
                    Ok(ReceiptResult {
                        id: Uuid::new_v4(),
                        status: "received".into(),
                        summary: json!({}),
                    }),
                )
                .await
                .unwrap();
        }
        let network = std::sync::Arc::new(InFlight {
            started: tokio::sync::Notify::new(),
            finish: tokio::sync::Notify::new(),
            fail: stage == "network_failure",
        });
        let task = if stage.starts_with("network") {
            let network = network.clone();
            let worker = Worker::new(DeliveryStore(pool.clone()));
            Some(tokio::spawn(async move {
                worker.run_with(&*network).await.unwrap()
            }))
        } else {
            None
        };
        if stage.starts_with("network") {
            tokio::time::timeout(
                std::time::Duration::from_secs(5),
                network.started.notified(),
            )
            .await
            .unwrap();
        }
        let private = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            app.community.post_commands.set_audience(
                &actor,
                school,
                post,
                command(post, revision, PostAudience::AuthorOnly),
            ),
        )
        .await
        .expect("privacy write must not wait for remote delivery")
        .unwrap();
        assert!(
            !sqlx::query_scalar::<_, bool>("SELECT forum_publication_is_current($1)")
                .bind(event)
                .fetch_one(&pool)
                .await
                .unwrap()
        );
        if stage == "leased" {
            assert!(
                !store
                    .ready_to_send(delivery.as_ref().unwrap())
                    .await
                    .unwrap()
            );
        }
        if let Some(work) = generation {
            preparation_store
                .finish(
                    &work,
                    Ok(Link {
                        value: String::new(),
                        generated_at: chrono::Utc::now(),
                        expires_at: None,
                    }),
                )
                .await
                .unwrap();
        }
        if let Some(task) = task {
            network.finish.notify_one();
            assert!(task.await.unwrap());
        }
        let state: String =
            sqlx::query_scalar("SELECT delivery_state FROM forum_outbox WHERE id=$1")
                .bind(event)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(
            state,
            if matches!(stage, "accepted" | "network") {
                "accepted"
            } else {
                "cancelled"
            }
        );
        app.community
            .post_commands
            .set_audience(
                &actor,
                school,
                post,
                command(
                    post,
                    private["revision"].as_i64().unwrap(),
                    PostAudience::Public,
                ),
            )
            .await
            .unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM forum_outbox WHERE post_id=$1")
                .bind(post)
                .fetch_one(&pool)
                .await
                .unwrap(),
            1
        );
        assert!(store.claim().await.unwrap().is_none());
    }
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {name} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
