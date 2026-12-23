use crate::{PgPool, Uuid, Value, approve_post, bootstrap, database, isolated, json};
use linjian_api::{
    business::SessionKind,
    community::domain::{PostInput, hot_posts::HotPostsQuery, public_post},
};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn optional_titles_preserve_schema_evidence_and_publication_boundaries() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_post_content_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("root", "内容管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (token, actor) =
        linjian_api::identity::south::adapter::postgres::Repository(app.pool.clone())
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
            "无标题测试校",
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
    let input: PostInput = serde_json::from_value(
        json!({"title":"  ","content":" 正文第一行\n👩‍💻第二行 ","image_asset_ids":[],"tags":[]}),
    )
    .unwrap();
    let created = app
        .community
        .post_management
        .management_write(&actor, school, None, input)
        .await
        .unwrap();
    assert_eq!(created.post.title, "");
    assert_eq!(created.post.content, "正文第一行\n👩‍💻第二行");
    assert_eq!(created.post.display_label, "正文第一行 👩‍💻第二行");
    let id = created.post.id;
    approve_post(&pool, &actor, id).await;
    let snapshot: Value = sqlx::query_scalar(
        "SELECT to_jsonb(s) FROM forum_publication_snapshots s WHERE post_id=$1",
    )
    .bind(id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(snapshot["title"], "");
    assert_eq!(snapshot["content"], "正文第一行\n👩‍💻第二行");
    let summaries = app
        .community
        .posts
        .post_summaries(
            &actor,
            school,
            linjian_api::business::Page {
                page_size: Some(10),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(summaries[0]["excerpt"], "正文第一行\n👩‍💻第二行");
    assert!(summaries[0].get("content").is_none());
    assert!(summaries[0].get("images").is_none());
    assert!(snapshot.get("display_label").is_none());
    let operations = crate::operations_fixture::Service(
        linjian_api::operations::south::adapter::postgres::Repository(
            pool.clone(),
            Default::default(),
        ),
    );
    let options = operations
        .execute(
            &actor,
            Some(school),
            crate::operations_fixture::Command::PostOptions {
                context: "operation.banner.create".into(),
                page: linjian_api::business::Page {
                    search: Some("正文第一行".into()),
                    ..Default::default()
                },
            },
        )
        .await
        .unwrap();
    assert_eq!(options[0]["id"], id.to_string());
    assert_eq!(options[0]["display_label"], "正文第一行 👩‍💻第二行");
    assert!(options[0].get("title").is_none());
    assert!(options[0].get("content").is_none());
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status) SELECT gen_random_uuid(),$1,$2,$3,'热榜评论','approved' FROM generate_series(1,3)").bind(school).bind(id).bind(root).execute(&pool).await.unwrap();
    let hot = app
        .community
        .hot_posts
        .hot_posts(&actor, school, HotPostsQuery::default())
        .await
        .unwrap();
    assert_eq!(hot.items[0].id, id);
    assert_eq!(hot.items[0].display_label, "正文第一行 👩‍💻第二行");
    let document = serde_json::to_value(&hot.items[0]).unwrap();
    assert!(document.get("title").is_none());
    assert!(document.get("content").is_none());
    let comments =
        linjian_api::community::south::adapter::postgres::Repository::new(app.pool.clone())
            .comments(&actor, school, Some(id), Default::default())
            .await
            .unwrap();
    assert_eq!(comments[0]["post_display_label"], "正文第一行 👩‍💻第二行");
    assert!(comments[0].get("_post").is_none());
    // Emoji display is a read projection; original Unicode survives PostgreSQL.
    let emoji_comment = Uuid::new_v4();
    let original = "😀 👩‍💻 👍🏽 🇨🇳";
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status) VALUES($1,$2,$3,$4,$5,'approved')")
        .bind(emoji_comment).bind(school).bind(id).bind(root).bind(original).execute(&pool).await.unwrap();
    let stored: String = sqlx::query_scalar("SELECT content FROM comments WHERE id=$1")
        .bind(emoji_comment)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stored, original);
    let router = linjian_api::http::app_router(app.clone());
    use axum::{
        body::{Body, to_bytes},
        http::{Request, StatusCode},
    };
    use tower::ServiceExt;
    for supplied_csrf in [false, true] {
        let mut request = Request::builder()
            .method("POST")
            .uri(format!("/api/v1/schools/{school}/emoji-previews"))
            .header("Cookie", format!("linjian_session={token}"))
            .header("Origin", "http://localhost:5173")
            .header("Content-Type", "application/vnd.api+json");
        if supplied_csrf {
            request = request.header("X-CSRF-Token", &actor.csrf);
        }
        let response = router
            .clone()
            .oneshot(
                request
                    .body(Body::from(
                        json!({"data":{"type":"emoji-previews","attributes":{"content":original}}})
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            if supplied_csrf {
                StatusCode::OK
            } else {
                StatusCode::FORBIDDEN
            }
        );
        if supplied_csrf {
            assert_eq!(response.headers()["cache-control"], "private, no-store");
            let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
            let document: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(
                document["data"]["attributes"]["segments"][0]["id"],
                "grinning"
            );
            assert!(document.to_string().contains(":woman_technologist:"));
        }
    }
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/schools/{school}/posts/{id}/comments"))
                .header("Cookie", format!("linjian_session={token}"))
                .header("Origin", "http://localhost:5173")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let document: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap()).unwrap();
    let projected = document["data"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == emoji_comment.to_string())
        .unwrap();
    assert_eq!(projected["attributes"]["content"], original);
    assert_eq!(
        projected["attributes"]["content_segments"][0]["id"],
        "grinning"
    );
    assert!(
        projected["attributes"]["content_segments"]
            .to_string()
            .contains(":woman_technologist:")
    );

    let current = app
        .community
        .post_management
        .management_detail(&actor, school, id)
        .await
        .unwrap();
    let intents: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox WHERE post_id=$1")
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap();
    let unchanged = app.community.post_management.management_write(&actor, school, Some(id), serde_json::from_value(json!({"title":" \n ","content":" 正文第一行\n👩‍💻第二行 ","image_asset_ids":[],"tags":[],"revision":current.post.revision})).unwrap()).await.unwrap();
    assert_eq!(unchanged.post.revision, current.post.revision);
    let after: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox WHERE post_id=$1")
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(after, intents);
    let titled = app.community.post_management.management_write(&actor, school, Some(id), serde_json::from_value(json!({"title":"主动添加标题","content":current.post.content,"image_asset_ids":[],"tags":[],"revision":current.post.revision})).unwrap()).await.unwrap();
    assert_eq!(titled.post.audit_status, "pending");
    assert!(titled.post.content_revision > current.post.content_revision);
    let cleared = app.community.post_management.management_write(&actor, school, Some(id), serde_json::from_value(json!({"title":"","content":titled.post.content,"image_asset_ids":[],"tags":[],"revision":titled.post.revision})).unwrap()).await.unwrap();
    assert_eq!(cleared.post.title, "");
    assert_eq!(cleared.post.display_label, current.post.display_label);
    assert!(
        app.community
            .post_management
            .management_write(
                &actor,
                school,
                Some(id),
                serde_json::from_value(
                    json!({"title":"旧修订","content":"正文","revision":current.post.revision})
                )
                .unwrap()
            )
            .await
            .is_err()
    );
    assert!(
        app.community
            .post_management
            .management_write(
                &actor,
                school,
                None,
                serde_json::from_value(json!({"title":"仅标题","content":"\u{200b}"})).unwrap()
            )
            .await
            .is_err()
    );
    let raw: Value = sqlx::query_scalar("SELECT linjian_post_document(p) FROM posts p WHERE id=$1")
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        public_post::project(raw).unwrap()["display_label"],
        current.post.display_label
    );
    let preserved: Value =
        sqlx::query_scalar("SELECT to_jsonb(s) FROM forum_publication_snapshots s WHERE id=$1")
            .bind(snapshot["id"].as_str().unwrap().parse::<Uuid>().unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(preserved, snapshot);
    let preview = app
        .community
        .post_import
        .preview_post_import(
            &actor,
            school,
            "posts.csv".into(),
            "正文\n导入无标题正文\n".as_bytes().to_vec(),
        )
        .await
        .unwrap();
    assert!(preview.errors.is_empty());
    assert_eq!(preview.row_labels, vec!["导入无标题正文"]);
    let stored: Value = sqlx::query_scalar("SELECT rows FROM post_import_jobs WHERE id=$1")
        .bind(preview.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(stored[0].get("display_label").is_none());
    assert!(stored[0]["post"].get("display_label").is_none());
    let digest = preview.digest.clone();
    database::migrate(&pool).await.unwrap();
    let restored = app
        .community
        .post_import
        .post_import_detail(&actor, school, preview.id)
        .await
        .unwrap();
    assert_eq!(restored.digest, digest);
    let committed = app.community.post_import.commit_post_import(&actor, school, preview.id, serde_json::from_value(json!({"revision":preview.revision,"digest":digest,"idempotency_key":Uuid::new_v4()})).unwrap()).await.unwrap();
    assert_eq!(committed.result.len(), 1);
    let title: String = sqlx::query_scalar("SELECT title FROM posts WHERE id=$1")
        .bind(committed.result[0])
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(title, "");
    sqlx::query("UPDATE posts SET visibility='deleted' WHERE id=$1")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    let comments =
        linjian_api::community::south::adapter::postgres::Repository::new(app.pool.clone())
            .comments(&actor, school, Some(id), Default::default())
            .await
            .unwrap();
    assert!(comments.is_empty());
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM comments WHERE post_id=$1 AND deleted",)
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap(),
        4
    );
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
