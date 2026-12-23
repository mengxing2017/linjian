use crate::{
    Body, PgPool, Request, SchoolFixtures, ServiceExt, StatusCode, Uuid, Value, approve_post,
    bootstrap, database, isolated, json, to_bytes,
};
use linjian_api::business::{Actor, Error, Page, SessionKind};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;

async fn create_post(
    app: &bootstrap::Application,
    pool: &PgPool,
    actor: &Actor,
    school: Uuid,
    title: &str,
    content: &str,
    approved: bool,
) -> Uuid {
    let value = app
        .community
        .post_commands
        .post(
            actor,
            school,
            None,
            serde_json::from_value(
                json!({"title":title,"content":content,"image_asset_ids":[],"tags":["scope"]}),
            )
            .unwrap(),
        )
        .await
        .unwrap();
    let id = value["id"].as_str().unwrap().parse().unwrap();
    if approved {
        approve_post(pool, actor, id).await;
    }
    id
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn post_search_literals_scope_visibility_pagination_and_read_only_boundaries() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_search_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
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
            "搜索测试校",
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
            "另一学校",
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
    let reader = app
        .managed_accounts
        .bootstrap("reader", "读者", "test-password-at-least-12", false)
        .await
        .unwrap();
    sqlx::query("WITH profile AS (INSERT INTO miniapp_users(account_id,nickname) VALUES($1,'搜索读者') RETURNING account_id) INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'fixture-app',account_id::text,account_id FROM profile ON CONFLICT DO NOTHING")
        .bind(reader)
        .execute(&pool)
        .await
        .unwrap();
    app.grant(&actor, school, reader, "member").await.unwrap();
    let (token, member) = IdentityRepository(app.pool.clone())
        .session(reader, SessionKind::Miniapp, None)
        .await
        .unwrap();
    let titled = create_post(
        &app,
        &pool,
        &actor,
        school,
        "scope 课本",
        "仅标题命中",
        true,
    )
    .await;
    let untitled = create_post(
        &app,
        &pool,
        &actor,
        school,
        "",
        "scope 正文课本 100% !_\\ AbC",
        true,
    )
    .await;
    let third = create_post(
        &app,
        &pool,
        &actor,
        school,
        "scope 普通",
        &("普通帖子".repeat(1000) + "尾部命中"),
        true,
    )
    .await;
    let pending = create_post(&app, &pool, &actor, school, "scope 待审", "课本", false).await;
    let own = Uuid::new_v4();
    sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content,tags) VALUES('web',$1,$2,$3,'scope 自己待审','课本','[\"scope\"]'::jsonb)")
        .bind(own)
        .bind(school)
        .bind(reader)
        .execute(&pool)
        .await
        .unwrap();
    let hidden = create_post(&app, &pool, &actor, school, "scope 隐藏", "课本", true).await;
    let deleted = create_post(&app, &pool, &actor, school, "scope 删除", "课本", true).await;
    sqlx::query("UPDATE posts SET visibility='hidden' WHERE id=$1")
        .bind(hidden)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE posts SET visibility='deleted' WHERE id=$1")
        .bind(deleted)
        .execute(&pool)
        .await
        .unwrap();
    create_post(&app, &pool, &actor, other, "scope 他校", "课本", true).await;
    sqlx::query("UPDATE posts SET is_top=true WHERE id=$1")
        .bind(titled)
        .execute(&pool)
        .await
        .unwrap();
    let mut own_nonpublic = vec![own];
    for (audit, visibility) in [
        ("rejected", "visible"),
        ("approved", "hidden"),
        ("approved", "deleted"),
    ] {
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO posts(created_via,id,school_id,author_id,title,content,tags) VALUES('web',$1,$2,$3,'scope 自己非公开','课本','[\"scope\"]'::jsonb)")
            .bind(id).bind(school).bind(reader)
            .execute(&pool).await.unwrap();
        if audit == "approved" {
            approve_post(&pool, &actor, id).await;
        } else {
            sqlx::query("UPDATE posts SET audit_status=$2 WHERE id=$1")
                .bind(id)
                .bind(audit)
                .execute(&pool)
                .await
                .unwrap();
        }
        sqlx::query("UPDATE posts SET visibility=$2 WHERE id=$1")
            .bind(id)
            .bind(visibility)
            .execute(&pool)
            .await
            .unwrap();
        own_nonpublic.push(id);
    }
    sqlx::query("INSERT INTO follows(school_id,follower_id,target_id) VALUES($1,$2,$3)")
        .bind(school)
        .bind(reader)
        .bind(root)
        .execute(&pool)
        .await
        .unwrap();
    for id in [titled, pending, hidden, own, own_nonpublic[1]] {
        sqlx::query("INSERT INTO post_reactions(school_id,post_id,account_id,kind) VALUES($1,$2,$3,'collect')")
            .bind(school).bind(id).bind(reader).execute(&pool).await.unwrap();
    }
    let before: Value =
        sqlx::query_scalar("SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM posts p")
            .fetch_one(&pool)
            .await
            .unwrap();
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();

    let tail = app
        .community
        .posts
        .post_summaries(
            &member,
            school,
            Page {
                search: Some("尾部命中".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(tail.len(), 1);
    assert_eq!(tail[0]["id"], third.to_string());
    assert!(!tail[0]["excerpt"].as_str().unwrap().contains("尾部命中"));

    for reader in [&actor, &member] {
        for page in [
            Page::default(),
            Page {
                page_size: Some(1),
                ..Default::default()
            },
            Page {
                page: Some(2),
                page_size: Some(2),
                ..Default::default()
            },
            Page {
                page: Some(100),
                ..Default::default()
            },
            Page {
                page_size: Some(100),
                ..Default::default()
            },
            Page {
                mine: Some(true),
                ..Default::default()
            },
            Page {
                mine: Some(true),
                status: Some("rejected".into()),
                ..Default::default()
            },
            Page {
                kind: Some("collect".into()),
                ..Default::default()
            },
            Page {
                kind: Some("following".into()),
                ..Default::default()
            },
            Page {
                tag: Some("scope".into()),
                ..Default::default()
            },
            Page {
                search: Some("课本".into()),
                ..Default::default()
            },
        ] {
            crate::assert_summary_equivalent(&app, reader, school, page).await;
        }
    }
    for keyword in ["%", "_", "!", "\\", "abc", " 100% "] {
        crate::assert_summary_equivalent(
            &app,
            &member,
            school,
            Page {
                search: Some(keyword.into()),
                ..Default::default()
            },
        )
        .await;
        let rows = app
            .community
            .posts
            .posts(
                &member,
                school,
                Page {
                    search: Some(keyword.into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(rows.len(), 1, "keyword={keyword}");
        assert_eq!(rows[0]["id"], untitled.to_string());
    }
    let matches = app
        .community
        .posts
        .posts(
            &member,
            school,
            Page {
                search: Some("课本".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(matches.len(), 2);
    assert_eq!(matches[0]["id"], titled.to_string());
    assert_eq!(matches[0]["is_top"], true);
    assert!(matches.iter().skip(1).all(|item| item["is_top"] == false));
    assert!(!matches.iter().any(|item| item["id"] == own.to_string()));
    assert!(!matches.iter().any(|item| {
        [pending, hidden, deleted]
            .iter()
            .any(|id| item["id"] == id.to_string())
    }));
    let privileged = app
        .community
        .posts
        .posts(&actor, school, Page::default())
        .await
        .unwrap();
    assert!(
        !privileged
            .iter()
            .any(|item| item["id"] == hidden.to_string())
    );
    assert!(
        !privileged
            .iter()
            .any(|item| item["id"] == pending.to_string())
    );
    assert!(
        !privileged
            .iter()
            .any(|item| item["id"] == deleted.to_string())
    );
    assert!(matches!(
        app.community
            .posts
            .posts(&member, other, Page::default())
            .await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        app.community
            .posts
            .post_summaries(&member, other, Page::default())
            .await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        app.community
            .posts
            .post_summaries(
                &member,
                school,
                Page {
                    search: Some("😀".repeat(101)),
                    ..Default::default()
                }
            )
            .await,
        Err(Error::Invalid(_))
    ));
    assert!(matches!(
        app.community
            .posts
            .posts(
                &member,
                school,
                Page {
                    search: Some("😀".repeat(101)),
                    ..Default::default()
                }
            )
            .await,
        Err(Error::Invalid(_))
    ));

    let router = linjian_api::http::app_router(app.clone());
    // Both transports share the same scope, including explicit false, relation
    // filters and attempts to request a nonpublic status outside the own list.
    for endpoint in ["posts", "post-summaries"] {
        for (query, expected) in [
            ("", vec![titled, untitled, third]),
            ("mine=false", vec![titled, untitled, third]),
            ("search=scope", vec![titled, untitled, third]),
            ("tag=scope", vec![titled, untitled, third]),
            ("kind=following", vec![titled, untitled, third]),
            ("kind=collect", vec![titled]),
            ("status=pending", vec![]),
            ("status=rejected", vec![]),
            ("mine=true", own_nonpublic[..3].to_vec()),
            ("mine=true&tag=scope", own_nonpublic[..3].to_vec()),
            ("mine=true&status=pending", vec![own]),
            ("mine=true&status=rejected", vec![own_nonpublic[1]]),
            ("mine=true&kind=collect", vec![own, own_nonpublic[1]]),
        ] {
            let response = router
                .clone()
                .oneshot(
                    Request::builder()
                        .uri(format!(
                            "/api/v1/schools/{school}/{endpoint}?page[size]=30&{query}"
                        ))
                        .header("authorization", format!("Bearer {token}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK, "{endpoint}?{query}");
            let document: Value =
                serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap())
                    .unwrap();
            let mut actual: Vec<String> = document["data"]
                .as_array()
                .unwrap()
                .iter()
                .map(|row| row["id"].as_str().unwrap().to_owned())
                .collect();
            let mut expected: Vec<String> = expected.iter().map(Uuid::to_string).collect();
            actual.sort();
            expected.sort();
            assert_eq!(actual, expected, "{endpoint}?{query}");
            assert_eq!(document["meta"]["page"]["has_more"], false);
        }
    }
    let mut mini_admin = actor.clone();
    mini_admin.session_kind = SessionKind::Miniapp;
    let public = app
        .community
        .posts
        .posts(&mini_admin, school, Page::default())
        .await
        .unwrap();
    assert_eq!(public.len(), 3);
    assert!(
        public
            .iter()
            .all(|row| row["audit_status"] == "approved" && row["visibility"] == "visible")
    );
    assert!(matches!(
        app.community
            .posts
            .detail(&mini_admin, school, own_nonpublic[1])
            .await,
        Err(Error::NotFound)
    ));
    let mut found = Vec::new();
    for number in [1, 2] {
        let response = router.clone().oneshot(Request::builder().uri(format!("/api/v1/schools/{school}/posts?search=scope&page[number]={number}&page[size]=2")).header("authorization", format!("Bearer {token}")).body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let document: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 100000).await.unwrap()).unwrap();
        assert_eq!(
            document["meta"]["page"],
            json!({"number":number,"size":2,"has_more":number==1})
        );
        let rows = document["data"].as_array().unwrap();
        assert_eq!(rows.len(), if number == 1 { 2 } else { 1 });
        for row in rows {
            assert_eq!(row["type"], "posts");
            assert_eq!(row["attributes"]["school_id"], school.to_string());
            assert!(row["attributes"]["published_at_text"].is_string());
            assert!(row["attributes"]["display_label"].is_string());
            assert!(!found.contains(&row["id"]));
            found.push(row["id"].clone());
        }
    }
    assert_eq!(found[0], titled.to_string());
    assert!(found.contains(&json!(third)));
    let after: Value = sqlx::query_scalar("SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM posts p")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(before, after);
    let after_outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(outbox, after_outbox);
    for id in own_nonpublic.iter().take(3) {
        let detail = app
            .community
            .posts
            .detail(&member, school, *id)
            .await
            .unwrap();
        assert_eq!(detail["id"], id.to_string());
    }
    for id in [pending, hidden, deleted, own_nonpublic[3]] {
        assert!(matches!(
            app.community.posts.detail(&member, school, id).await,
            Err(Error::NotFound)
        ));
    }
    let summaries = app
        .community
        .posts
        .post_summaries(&member, school, Page::default())
        .await
        .unwrap();
    sqlx::raw_sql("CREATE OR REPLACE FUNCTION linjian_post_list_document(item posts, viewer uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$ BEGIN RAISE EXCEPTION 'full post projection must not execute for summaries'; END $$")
        .execute(&pool).await.unwrap();
    assert_eq!(
        app.community
            .posts
            .post_summaries(&member, school, Page::default())
            .await
            .unwrap(),
        summaries
    );
    sqlx::query("UPDATE schools SET active=false WHERE id=$1")
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        app.community
            .posts
            .posts(&member, school, Page::default())
            .await,
        Err(Error::SchoolUnavailable)
    ));
    assert!(matches!(
        app.community
            .posts
            .post_summaries(&member, school, Page::default())
            .await,
        Err(Error::SchoolUnavailable)
    ));
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
