use crate::{PgPool, SchoolFixtures, Uuid, Value, bootstrap, database, isolated, json};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Error, SessionKind},
    identity::domain::cancellation::{
        BlockInput, CancelInput, GovernanceQuery, NOTICE_VERSION, ReceiptInput, RevokeInput,
    },
    miniapp_users::{
        domain::StatusInput,
        south::{adapter::postgres::Repository, port::ProfileStore},
    },
};

async fn post_image(pool: &PgPool, school: Uuid, owner: Uuid) -> Uuid {
    let asset = Uuid::new_v4();
    let files = linjian_api::media::south::adapter::filesystem::Files::default();
    sqlx::query("INSERT INTO file_assets(id,school_id,owner_id,purpose,store_id,mime_type,size_bytes,width,height,sha256,upload_sha256,processing_version,state,idempotency_key,expires_at) VALUES($1,$2,$3,'post_image',$4,'image/jpeg',100,2,2,repeat('a',64),repeat('a',64),'post_jpeg_v2','ready',$1,now()+interval '1 day')")
        .bind(asset).bind(school).bind(owner).bind(files.store_id).execute(pool).await.unwrap();
    asset
}

async fn read_post_response(
    app: &bootstrap::Application,
    school: Uuid,
    path: &str,
    auth: (&str, String),
) -> Value {
    use crate::{Body, Request, ServiceExt, StatusCode, to_bytes};
    let response = linjian_api::http::app_router(app.clone())
        .oneshot(
            Request::get(format!("/api/v1/schools/{school}/{path}"))
                .header(auth.0, auth.1)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK, "{path}");
    serde_json::from_slice(&to_bytes(response.into_body(), 1_000_000).await.unwrap()).unwrap()
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL and identity fingerprint keys"]
async fn cancellation_preserves_discussions_and_registration_blocks_survive_identity_release() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("account_cancellation_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (admin_token, actor) = IdentityRepository(app.pool.clone())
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
            &actor,
            "注销测试学校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap()["id"]
        .clone();
    let repo = Repository(pool.clone());
    let school_id: Uuid = school.as_str().unwrap().parse().unwrap();
    sqlx::query("INSERT INTO school_hot_rankings(school_id,month_enabled) VALUES($1,true)")
        .bind(school_id)
        .execute(&pool)
        .await
        .unwrap();
    let reader = app
        .managed_accounts
        .bootstrap("summary-reader", "读者", "test-password-at-least-12", false)
        .await
        .unwrap();
    sqlx::query("WITH u AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'读者') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'summary-test',account_id::text,account_id FROM u")
        .bind(reader).execute(&pool).await.unwrap();
    app.grant(&actor, school_id, reader, "member")
        .await
        .unwrap();
    let (reader_token, reader_actor) = IdentityRepository(app.pool.clone())
        .session(reader, SessionKind::Miniapp, None)
        .await
        .unwrap();
    crate::phone_bindings_tests::verify_fixture_phone(&pool, reader).await;
    let own_image = post_image(&pool, school_id, reader).await;
    let auth = || ("authorization", format!("Bearer {reader_token}"));
    for (openid, banned) in [("ordinary", false), ("blocked", true)] {
        let progress = app
            .onboarding
            .start("cancellation-test-app", openid)
            .await
            .unwrap();
        app.onboarding
            .command(
                "confirm",
                serde_json::from_value(json!({"ticket":progress["ticket"],"acceptances":[]}))
                    .unwrap(),
            )
            .await
            .unwrap();
        let ready=app.onboarding.command("complete",serde_json::from_value(json!({"ticket":progress["ticket"],"school_id":school,"request_key":Uuid::new_v4(),"profile":{"nickname":"注销测试用户","avatar":{"kind":"default"}}})).unwrap()).await.unwrap();
        let account: Uuid = ready["user"]["id"].as_str().unwrap().parse().unwrap();
        crate::phone_bindings_tests::verify_fixture_phone(&pool, account).await;
        let member = app
            .request_auth
            .authenticate(
                ready["access_token"].as_str().unwrap(),
                SessionKind::Miniapp,
            )
            .await
            .unwrap();
        let title = "校园公告";
        let content = "图书馆周末开放";
        let asset = post_image(&pool, school_id, account).await;
        let post = app
            .community
            .post_commands
            .post(
                &member,
                school.as_str().unwrap().parse().unwrap(),
                None,
                serde_json::from_value(
                    json!({"title":title,"content":content,"image_asset_ids":[asset],"tags":[]}),
                )
                .unwrap(),
            )
            .await
            .unwrap();
        let post_id: Uuid = post["id"].as_str().unwrap().parse().unwrap();
        crate::approve_post(&pool, &actor, post_id).await;
        let root_comment = Uuid::new_v4();
        let reply_comment = Uuid::new_v4();
        for (id, author, parent, text, visibility) in [
            (root_comment, account, None, "公开评论正文", "visible"),
            (
                reply_comment,
                reader,
                Some(root_comment),
                "同学的公开回复",
                "visible",
            ),
            (Uuid::new_v4(), account, None, "隐藏评论正文", "hidden"),
        ] {
            sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,parent_id,content,audit_status,visibility) VALUES($1,$2,$3,$4,$5,$6,'approved',$7)")
                .bind(id).bind(school_id).bind(post_id).bind(author).bind(parent).bind(text).bind(visibility).execute(&pool).await.unwrap();
        }
        if !banned {
            let own = app.community.post_commands.post(&reader_actor,school_id,None,serde_json::from_value(json!({"title":"我的公告","content":"我发的帖子","image_asset_ids":[own_image],"tags":[]})).unwrap()).await.unwrap();
            let own_id: Uuid = own["id"].as_str().unwrap().parse().unwrap();
            crate::approve_post(&pool, &actor, own_id).await;
            for collected in [post_id, own_id] {
                sqlx::query("INSERT INTO post_reactions(school_id,post_id,account_id,kind) VALUES($1,$2,$3,'collect')")
                    .bind(school_id).bind(collected).bind(reader).execute(&pool).await.unwrap();
            }
        }
        let pending=app.community.post_commands.post(&member,school_id,None,serde_json::from_value(json!({"title":"待审核标题","content":"待审核正文","image_asset_ids":[],"tags":[]})).unwrap()).await.unwrap();
        let pending_id: Uuid = pending["id"].as_str().unwrap().parse().unwrap();
        if banned {
            let profile = repo.own(account).await.unwrap();
            repo.status(
                &actor,
                None,
                account,
                StatusInput {
                    status: "banned".into(),
                    reason: "违规封禁".into(),
                    revision: profile.revision,
                    operation: None,
                    ban_id: None,
                    duration_seconds: None,
                    ban_expires_at: None,
                },
            )
            .await
            .unwrap();
            let profile = repo.own(account).await.unwrap();
            repo.status(
                &actor,
                None,
                account,
                StatusInput {
                    status: "banned".into(),
                    reason: "重复处置".into(),
                    revision: profile.revision,
                    operation: None,
                    ban_id: None,
                    duration_seconds: None,
                    ban_expires_at: None,
                },
            )
            .await
            .unwrap();
            let count:i64=sqlx::query_scalar("SELECT count(*) FROM miniapp_registration_blocks WHERE source_account_id=$1 AND status='active'").bind(account).fetch_one(&pool).await.unwrap();
            assert_eq!(count, 1);
            let extra = app
                .lifecycle
                .create_block(
                    &actor,
                    BlockInput {
                        account_id: account,
                        reason: "平台独立处置".into(),
                        confirmation_text: "确认禁止注册".into(),
                        admin_password: String::new(),
                    },
                )
                .await
                .unwrap();
            assert_eq!(extra["origin"], "platform");
            assert_eq!(extra["reason"], "平台独立处置");
            let extra_id = extra["id"].as_str().unwrap().parse().unwrap();
            let rows = app
                .lifecycle
                .blocks(
                    &actor,
                    serde_json::from_value::<GovernanceQuery>(json!({"record_id":extra_id}))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(rows[0]["subject"]["account_id"], json!(account));
            assert_eq!(rows[0]["subject"]["account_status"], "banned");
            let mismatched = app
                .lifecycle
                .revoke_block(
                    &actor,
                    extra_id,
                    RevokeInput {
                        admin_password: String::new(),
                        revision: extra["revision"].as_i64().unwrap(),
                        reason: "错误账号不得解除".into(),
                        expected_source_account_id: Uuid::new_v4(),
                        evidence_ref: "AP-230".into(),
                    },
                )
                .await;
            assert!(matches!(mismatched, Err(Error::Conflict)));
            app.lifecycle
                .revoke_block(
                    &actor,
                    extra_id,
                    RevokeInput {
                        admin_password: String::new(),
                        revision: extra["revision"].as_i64().unwrap(),
                        reason: "只解除平台处置".into(),
                        expected_source_account_id: account,
                        evidence_ref: "AP-231".into(),
                    },
                )
                .await
                .unwrap();
            let profile = repo.own(account).await.unwrap();
            repo.status(
                &actor,
                None,
                account,
                StatusInput {
                    status: "normal".into(),
                    reason: "独立解封账号".into(),
                    revision: profile.revision,
                    operation: None,
                    ban_id: None,
                    duration_seconds: None,
                    ban_expires_at: None,
                },
            )
            .await
            .unwrap();
            let active:i64=sqlx::query_scalar("SELECT count(*) FROM miniapp_registration_blocks WHERE source_account_id=$1 AND status='active'").bind(account).fetch_one(&pool).await.unwrap();
            assert_eq!(active, 1);
            let profile = repo.own(account).await.unwrap();
            repo.status(
                &actor,
                None,
                account,
                StatusInput {
                    status: "banned".into(),
                    reason: "再次封禁".into(),
                    revision: profile.revision,
                    operation: None,
                    ban_id: None,
                    duration_seconds: None,
                    ban_expires_at: None,
                },
            )
            .await
            .unwrap();
        }
        if banned {
            assert!(matches!(
                app.lifecycle
                    .challenge(&member, "cancellation-test-app", openid)
                    .await,
                Err(Error::MiniappBanned)
            ));
            let count: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM account_cancellation_requests WHERE account_id=$1",
            )
            .bind(account)
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(count, 0);
            assert!(matches!(
                app.onboarding.start("cancellation-test-app", openid).await,
                Err(Error::MiniappBanned)
            ));
            continue;
        }
        assert!(matches!(
            app.lifecycle
                .challenge(&actor, "cancellation-test-app", openid)
                .await,
            Err(Error::Forbidden)
        ));
        let mut other = member.clone();
        other.id = Uuid::new_v4();
        assert!(matches!(
            app.lifecycle
                .challenge(&other, "cancellation-test-app", openid)
                .await,
            Err(Error::Forbidden)
        ));
        let challenge = app
            .lifecycle
            .challenge(&member, "cancellation-test-app", openid)
            .await
            .unwrap();
        let input = json!({"challenge":challenge["challenge"],"request_key":Uuid::new_v4(),"confirmation_text":"确认注销","notice_version":NOTICE_VERSION});
        assert!(matches!(
            app.lifecycle
                .cancel(&other, serde_json::from_value(input.clone()).unwrap())
                .await,
            Err(Error::Forbidden)
        ));
        // An Actor extracted before revocation must not authorize a later write.
        let mut revocation = pool.begin().await.unwrap();
        sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
            .bind(account)
            .execute(&mut *revocation)
            .await
            .unwrap();
        let cancellation_app = app.clone();
        let stale_member = member.clone();
        let stale_input = input.clone();
        let cancellation = tokio::spawn(async move {
            cancellation_app
                .lifecycle
                .cancel(&stale_member, serde_json::from_value(stale_input).unwrap())
                .await
        });
        sqlx::query("DELETE FROM sessions WHERE account_id=$1")
            .bind(account)
            .execute(&mut *revocation)
            .await
            .unwrap();
        revocation.commit().await.unwrap();
        assert!(matches!(
            cancellation.await.unwrap(),
            Err(Error::Unauthorized)
        ));
        let (token, member) = IdentityRepository(app.pool.clone())
            .session(account, SessionKind::Miniapp, None)
            .await
            .unwrap();
        // Expired confirmation cannot be used even with a current login.
        sqlx::query("UPDATE account_cancellation_challenges SET expires_at=now()-interval '1 second' WHERE token_hash=$1").bind(linjian_api::business::hash(challenge["challenge"].as_str().unwrap())).execute(&pool).await.unwrap();
        assert!(matches!(
            app.lifecycle
                .cancel(&member, serde_json::from_value(input.clone()).unwrap())
                .await,
            Err(Error::Unauthorized)
        ));
        let challenge = app
            .lifecycle
            .challenge(&member, "cancellation-test-app", openid)
            .await
            .unwrap();
        let input = json!({"challenge":challenge["challenge"],"request_key":Uuid::new_v4(),"confirmation_text":"确认注销","notice_version":NOTICE_VERSION});
        {
            use axum::{
                body::Body,
                http::{Request, StatusCode},
            };
            use tower::ServiceExt;
            let router = linjian_api::http::app_router(app.clone());
            for (path, resource, attributes) in [
                (
                    "/api/v1/auth/miniapp/cancellation-challenges",
                    "cancellation-challenges",
                    json!({"code":"fresh"}),
                ),
                (
                    "/api/v1/auth/miniapp/account-cancellations",
                    "account-cancellations",
                    input.clone(),
                ),
            ] {
                let denied = router
                    .clone()
                    .oneshot(
                        Request::post(path)
                            .header("content-type", "application/vnd.api+json")
                            .body(Body::from(
                                json!({"data":{"type":resource,"attributes":attributes}})
                                    .to_string(),
                            ))
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);
            }
            let denied = router.oneshot(Request::post("/api/v1/auth/miniapp/cancellation-challenges").header("authorization", format!("Bearer {token}")).header("origin", "https://evil.example").header("content-type", "application/vnd.api+json").body(Body::from(json!({"data":{"type":"cancellation-challenges","attributes":{"code":"fresh"}}}).to_string())).unwrap()).await.unwrap();
            assert_eq!(denied.status(), StatusCode::FORBIDDEN);
        }
        let first = app
            .lifecycle
            .cancel(
                &member,
                serde_json::from_value::<CancelInput>(input.clone()).unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(first["state"], "closing");
        assert!(matches!(
            app.lifecycle
                .cancel(&member, serde_json::from_value(input).unwrap())
                .await,
            Err(Error::Unauthorized)
        ));
        {
            use axum::{
                body::Body,
                http::{Request, StatusCode},
            };
            use tower::ServiceExt;
            let router = linjian_api::http::app_router(app.clone());
            let response=router.clone().oneshot(Request::post("/api/v1/auth/miniapp/account-cancellations/status").header("content-type", "application/vnd.api+json").body(Body::from(json!({"data":{"type":"account-cancellation-status","attributes":{"challenge":challenge["challenge"]}}}).to_string())).unwrap()).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert!(
                response.headers()["cache-control"]
                    .to_str()
                    .unwrap()
                    .contains("no-store")
            );
            let denied=router.oneshot(Request::post("/api/v1/auth/miniapp/cancellation-challenges").header("origin", "https://evil.example").header("content-type", "application/vnd.api+json").body(Body::from(json!({"data":{"type":"cancellation-challenges","attributes":{"code":"untrusted"}}}).to_string())).unwrap()).await.unwrap();
            assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);
        }
        assert!(
            app.request_auth
                .authenticate(
                    ready["access_token"].as_str().unwrap(),
                    SessionKind::Miniapp
                )
                .await
                .is_err()
        );
        assert!(
            repo.profile(
                &serde_json::from_value(ready["user"].clone()).unwrap(),
                serde_json::from_value(
                    json!({"nickname":"不能复活","avatar_asset_id":null,"revision":1})
                )
                .unwrap()
            )
            .await
            .is_err()
        );
        let projected=IdentityRepository(app.pool.clone()).privacy_projection(json!({"author_id":account,"author_name":"原昵称","content":"13800138000","image_items":[{"url":"private"}]})).await.unwrap();
        assert_eq!(projected["author_id"], Value::Null);
        assert_eq!(projected["author_name"], "账号已注销");
        assert_eq!(projected["content"], "内容隐私处理中");
        assert_eq!(projected["image_items"], json!([]));
        crate::assert_summary_equivalent(&app, &reader_actor, school_id, Default::default()).await;
        for (path, text_field, is_detail) in [
            (
                "post-summaries?search=%E5%9B%BE%E4%B9%A6%E9%A6%86",
                "excerpt",
                false,
            ),
            ("posts?search=%E5%9B%BE%E4%B9%A6%E9%A6%86", "content", false),
            (&format!("posts/{post_id}"), "content", true),
        ] {
            use crate::{Body, Request, ServiceExt, StatusCode, to_bytes};
            let response = linjian_api::http::app_router(app.clone())
                .oneshot(
                    Request::builder()
                        .uri(format!("/api/v1/schools/{school_id}/{path}"))
                        .header("authorization", format!("Bearer {reader_token}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(response.headers()["cache-control"], "private, no-store");
            let document: Value =
                serde_json::from_slice(&to_bytes(response.into_body(), 1_000_000).await.unwrap())
                    .unwrap();
            let row = if is_detail {
                &document["data"]
            } else {
                document["data"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|row| row["id"] == post_id.to_string())
                    .unwrap()
            };
            assert_eq!(row["attributes"]["author_id"], Value::Null);
            assert_eq!(row["attributes"]["author_name"], "账号已注销");
            assert_eq!(row["attributes"]["account_state"], "cancelled");
            assert!(row["attributes"]["author_avatar_url"].is_null());
            assert_eq!(row["attributes"][text_field], content);
            assert_eq!(row["attributes"]["title"], title);
            assert_eq!(row["attributes"]["display_label"], title);
            if text_field == "excerpt" {
                assert_eq!(row["attributes"]["image_count"], 0);
                assert_eq!(row["attributes"]["image_previews"], json!([]));
                assert_eq!(row["attributes"]["cover"], Value::Null);
                for key in ["content", "_summary_content", "image_asset_ids"] {
                    assert!(row["attributes"].get(key).is_none());
                }
            } else {
                for key in ["images", "image_items", "image_asset_ids"] {
                    assert_eq!(row["attributes"][key], json!([]));
                }
            }
        }
        for path in [
            "hot-posts",
            "hot-posts?period=week",
            "hot-posts?period=month",
        ] {
            let ranking = read_post_response(&app, school_id, path, auth()).await;
            let ranked = ranking["data"]
                .as_array()
                .unwrap()
                .iter()
                .find(|row| row["id"] == json!(post_id))
                .unwrap_or_else(|| panic!("post {post_id} should appear on {path}: {ranking}"));
            assert_eq!(ranked["attributes"]["display_label"], title, "{path}");
        }
        let other_school = Uuid::new_v4();
        for (id, ranked_school, expected) in [
            (post_id, school_id, title),
            (post_id, other_school, "内容隐私处理中"),
            (pending_id, school_id, "内容隐私处理中"),
        ] {
            let projected = IdentityRepository(app.pool.clone())
                .privacy_projection(json!({"data": {"type": "hot-posts", "id": id, "attributes": {
                    "school_id": ranked_school, "display_label": title, "content": "非热榜字段", "author_id": account,
                }}}))
                .await
                .unwrap();
            let attributes = &projected["data"]["attributes"];
            assert_eq!(attributes["display_label"], expected);
            assert_eq!(attributes["content"], "内容隐私处理中");
            assert!(attributes["author_id"].is_null());
        }
        let state = read_post_response(
            &app,
            school_id,
            &format!("posts/{post_id}/interaction-state"),
            auth(),
        )
        .await;
        assert_eq!(state["data"]["id"], json!(post_id));
        let threads = read_post_response(
            &app,
            school_id,
            &format!("posts/{post_id}/comment-threads"),
            auth(),
        )
        .await;
        assert_eq!(threads["data"].as_array().unwrap().len(), 1);
        let thread = &threads["data"][0]["attributes"];
        assert_eq!(thread["root_state"], "available");
        assert_eq!(thread["root"]["id"], json!(root_comment));
        assert_eq!(thread["root"]["content"], "公开评论正文");
        assert_eq!(thread["root"]["author_name"], "账号已注销");
        assert_eq!(thread["root"]["author_id"], Value::Null);
        assert!(thread["root"]["author_avatar_url"].is_null());
        assert_eq!(thread["replies"][0]["content"], "同学的公开回复");
        let flat_comments = read_post_response(
            &app,
            school_id,
            &format!("posts/{post_id}/comments"),
            auth(),
        )
        .await;
        assert_eq!(flat_comments["data"].as_array().unwrap().len(), 2);
        assert!(!flat_comments.to_string().contains("隐藏评论正文"));
        let context = read_post_response(
            &app,
            school_id,
            &format!("posts/{post_id}/comments/{root_comment}/context"),
            auth(),
        )
        .await;
        assert_eq!(
            context["data"]["attributes"]["root"]["content"],
            "公开评论正文"
        );
        let replies = read_post_response(
            &app,
            school_id,
            &format!("comment-threads/{root_comment}/replies"),
            auth(),
        )
        .await;
        let reply = &replies["data"][0]["attributes"];
        assert_eq!(reply["content"], "同学的公开回复");
        assert_eq!(reply["reply_context"]["excerpt"], "公开评论正文");
        assert_eq!(reply["reply_context"]["author_id"], Value::Null);
        if !banned {
            for filter in ["", "&kind=collect"] {
                let path = format!("post-summaries?page[size]=1{filter}");
                let first = read_post_response(&app, school_id, &path, auth()).await;
                assert_eq!(first["data"][0]["attributes"]["author_id"], json!(reader));
                assert_eq!(first["data"][0]["attributes"]["image_count"], 1);
                assert_eq!(first["meta"]["page"]["has_more"], true);
                let second =
                    read_post_response(&app, school_id, &format!("{path}&page[number]=2"), auth())
                        .await;
                assert_eq!(second["data"][0]["id"], json!(post_id));
                assert_eq!(second["data"][0]["attributes"]["image_count"], 0);
                assert_eq!(second["meta"]["page"]["has_more"], false);
            }
            let own = read_post_response(&app, school_id, "post-summaries?mine=true", auth()).await;
            assert_eq!(own["data"].as_array().unwrap().len(), 1);
            let summary = &own["data"][0]["attributes"];
            assert_eq!(summary["author_id"], json!(reader));
            assert_eq!(summary["image_count"], 1);
            assert_eq!(summary["cover"], summary["image_previews"][0]["url"]);
        }
        for path in [
            format!("posts/{post_id}/review"),
            format!("post-management/{post_id}"),
        ] {
            let review = read_post_response(
                &app,
                school_id,
                &path,
                ("cookie", format!("linjian_session={admin_token}")),
            )
            .await;
            let original = &review["data"]["attributes"];
            assert_eq!(original["content"], content);
            assert_eq!(original["author_id"], Value::Null);
            assert_eq!(original["author_nickname"], "账号已注销");
            assert_eq!(original["images"], json!([]));
        }
        let managed_comment = read_post_response(
            &app,
            school_id,
            &format!("comments/{root_comment}"),
            ("cookie", format!("linjian_session={admin_token}")),
        )
        .await;
        assert_eq!(
            managed_comment["data"]["attributes"]["content"],
            "公开评论正文"
        );
        let restricted=IdentityRepository(app.pool.clone()).privacy_projection(json!({"data":{"type":"post-management","id":pending_id,"attributes":{"school_id":school_id,"author_id":account,"audit_status":"approved","visibility":"visible","content":"待审核正文"}}})).await.unwrap();
        assert_eq!(
            restricted["data"]["attributes"]["content"],
            "内容隐私处理中"
        );
        let management=IdentityRepository(app.pool.clone()).privacy_projection(json!({"data":{"type":"post-management","id":post_id,"attributes":{"school_id":school_id,"author_id":account,"audit_status":"approved","visibility":"visible","content":content,"review_note":"内部审核说明"}}})).await.unwrap();
        assert_eq!(management["data"]["attributes"]["content"], content);
        assert_eq!(
            management["data"]["attributes"]["review_note"],
            "内容隐私处理中"
        );
        let nested=IdentityRepository(app.pool.clone()).privacy_projection(json!({"data":{"type":"posts","id":post_id,"attributes":{"author_id":account,"display_label":"旧标题","content":"旧正文","declared_student_name":"旧姓名"}}})).await.unwrap();
        assert_eq!(nested["data"]["attributes"]["content"], "内容隐私处理中");
        assert_eq!(
            nested["data"]["attributes"]["display_label"],
            "内容隐私处理中"
        );
        assert!(nested["data"]["attributes"]["declared_student_name"].is_null());
        let baseline = include_str!("../../migrations/0009_functions_triggers.sql");
        let reference = baseline
            .split("CREATE FUNCTION linjian_privacy_projection(")
            .nth(1)
            .unwrap()
            .split("CREATE FUNCTION linjian_post_image_items(")
            .next()
            .unwrap();
        let reference =
            format!("CREATE OR REPLACE FUNCTION linjian_privacy_projection({reference}")
                .replace("linjian_privacy_projection", "linjian_privacy_reference");
        sqlx::raw_sql(sqlx::AssertSqlSafe(reference))
            .execute(&pool)
            .await
            .unwrap();
        for document in [
            json!({"data":{"id":post_id,"attributes":{"content":"private","images":["private"],"display_name":"name"}}}),
            json!({"nested":[{"id":account,"attributes":{"nickname":"name","contact":"phone"}},{"object_id":post_id,"payload":{"content":"private"},"message":{}},{"post_id":post_id,"title":"private"}]}),
            json!([null,42,"id",{"id":"not-a-uuid","author_id":Uuid::new_v4(),"attributes":{"content":"public"}},{"actor_id":account,"message":["private"],"tags":["private"]}]),
            json!({"id":post_id,"author_id":"unknown","attributes":{"content":"private","nested":[{"id":post_id,"content":"private"}]}}),
        ] {
            let (actual, expected): (Value, Value) = sqlx::query_as(
                "SELECT linjian_privacy_projection($1),linjian_privacy_reference($1)",
            )
            .bind(document)
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(actual, expected);
        }
        let document: Value =
            sqlx::query_scalar("SELECT linjian_post_document(p) FROM posts p WHERE id=$1")
                .bind(post_id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert!(document["author_id"].is_null());
        assert_eq!(document["content"], content);
        {
            use linjian_api::outbox::south::port::OutboxStore;
            let outbox = linjian_api::outbox::south::adapter::postgres::Repository(pool.clone());
            assert!(outbox.claim().await.unwrap().is_none());
        }
        assert!(
            IdentityRepository(app.pool.clone())
                .cleanup_cancelled_account()
                .await
                .unwrap()
        );
        let receipt = app
            .lifecycle
            .receipt(ReceiptInput {
                challenge: challenge["challenge"].as_str().unwrap().into(),
            })
            .await
            .unwrap();
        assert_eq!(receipt["state"], "cancelled");
        assert_eq!(receipt["phase"], "manual_review");
        assert!(receipt["completed_at"].is_null());
        assert!(receipt.get("subject").is_none());
        let lookup = || {
            serde_json::from_value(json!({"record_id":receipt["id"],"phase":"manual_review"}))
                .unwrap()
        };
        let review = app
            .lifecycle
            .cleanup_requests(&actor, lookup())
            .await
            .unwrap();
        assert_eq!(review.len(), 1);
        assert_eq!(
            review[0]["subject"],
            json!({"account_id":account,"lifecycle":"cancelled","nickname":null,"school_name":null,"account_status":null})
        );
        assert!(matches!(
            app.lifecycle.cleanup_requests(&member, lookup()).await,
            Err(Error::Forbidden)
        ));
        let preserved: Uuid = sqlx::query_scalar("SELECT author_id FROM posts WHERE id=$1")
            .bind(post_id)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(preserved, account);
        let after_cleanup: Value =
            sqlx::query_scalar("SELECT linjian_post_document(p) FROM posts p WHERE id=$1")
                .bind(post_id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(after_cleanup["content"], content);
        assert!(after_cleanup["author_id"].is_null());
        assert!(
            sqlx::query("UPDATE accounts SET active=true,lifecycle_state='active' WHERE id=$1")
                .bind(account)
                .execute(&pool)
                .await
                .is_err()
        );
        let next = app.onboarding.start("cancellation-test-app", openid).await;
        if banned {
            assert!(matches!(next, Err(Error::Policy("registration_blocked"))));
        } else {
            let next = next.unwrap();
            assert_eq!(next["state"], "school_required");
            assert!(next.get("access_token").is_none());
            app.onboarding
                .command(
                    "confirm",
                    serde_json::from_value(json!({"ticket":next["ticket"],"acceptances":[]}))
                        .unwrap(),
                )
                .await
                .unwrap();
            let ready=app.onboarding.command("complete",serde_json::from_value(json!({"ticket":next["ticket"],"school_id":school,"request_key":Uuid::new_v4(),"profile":{"nickname":"重新入驻用户","avatar":{"kind":"default"}}})).unwrap()).await.unwrap();
            assert_ne!(ready["user"]["id"], json!(account));
        }
    }
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
