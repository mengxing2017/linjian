use crate::{PgPool, Uuid, database, isolated};
use serde_json::Value;

async fn definitions(pool: &PgPool) -> Vec<String> {
    sqlx::query_scalar("SELECT prosrc FROM pg_proc WHERE oid IN ('forum_enqueue_post()'::regprocedure,'forum_create_source_intent(posts,text)'::regprocedure) ORDER BY proname")
        .fetch_all(pool).await.unwrap()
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

async fn publication(pool: &PgPool) -> Value {
    sqlx::query_scalar("SELECT jsonb_build_object('posts',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM posts p),'events',(SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM forum_outbox o),'versions',(SELECT jsonb_agg(to_jsonb(v) ORDER BY post_id) FROM forum_source_versions v),'snapshots',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM forum_publication_snapshots s))")
        .fetch_one(pool).await.unwrap()
}

async fn publish(pool: &PgPool, school: Uuid, author: Uuid, title: &str) {
    let post = Uuid::new_v4();
    let snapshot = Uuid::new_v4();
    let mut transaction = pool.begin().await.unwrap();
    sqlx::query("INSERT INTO posts(id,school_id,author_id,title,content,created_via) VALUES($1,$2,$3,$4,$4,'web')")
        .bind(post).bind(school).bind(author).bind(title).execute(&mut *transaction).await.unwrap();
    sqlx::query("WITH decision AS (
        INSERT INTO moderation_events(id,school_id,actor_id,object_id,object_kind,decision,reason,decision_source,content_revision,review_digest)
        SELECT gen_random_uuid(),school_id,author_id,id,'post','approved','迁移夹具','human',content_revision,repeat('a',64) FROM posts WHERE id=$1
        RETURNING id
    ) INSERT INTO forum_publication_snapshots(id,school_id,post_id,author_id,content_revision,approved_post_revision,moderation_event_id,moderator_id,title,content,images,tags,content_digest,summary,summary_algorithm,preview_digest,link_policy,decision_source)
    SELECT $2,school_id,posts.id,author_id,content_revision,revision+1,decision.id,author_id,title,content,'[]'::jsonb,tags,repeat('a',64),content,'plain-v1',repeat('a',64),'{}'::jsonb,'human'
    FROM posts CROSS JOIN decision WHERE posts.id=$1")
        .bind(post).bind(snapshot).execute(&mut *transaction).await.unwrap();
    sqlx::query("UPDATE posts SET audit_status='approved',approved_snapshot_id=$2,revision=revision+1 WHERE id=$1")
        .bind(post).bind(snapshot).execute(&mut *transaction).await.unwrap();
    transaction.commit().await.unwrap();
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn school_lock_migration_only_changes_lock_modes_and_preserves_publication() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("school_lock_upgrade_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::MIGRATOR.run_to(19, &pool).await.unwrap();
    let school = Uuid::new_v4();
    let author = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO schools(id,name,latitude,longitude) VALUES($1,'历史迁移学校',23.1,113.3)",
    )
    .bind(school)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,'legacy-author','历史迁移作者',true)")
        .bind(author).execute(&pool).await.unwrap();
    publish(&pool, school, author, "迁移前已发布正文").await;
    let old = definitions(&pool).await;
    let before = publication(&pool).await;
    assert_eq!(before["events"].as_array().unwrap().len(), 1);
    database::MIGRATOR.run_to(20, &pool).await.unwrap();
    let new = definitions(&pool).await;
    assert_eq!(old.len(), 2);
    assert_eq!(new.len(), 2);
    for (old, new) in old.iter().zip(&new) {
        assert!(old.contains("FROM schools WHERE") && old.contains("FOR UPDATE"));
        assert_eq!(
            normalize(&old.replace("FOR UPDATE", "FOR SHARE")),
            normalize(new)
        );
    }
    assert_eq!(before, publication(&pool).await);
    let triggers: i64 = sqlx::query_scalar("SELECT count(*) FROM pg_trigger WHERE tgrelid='posts'::regclass AND tgfoid='forum_enqueue_post()'::regprocedure AND NOT tgisinternal")
        .fetch_one(&pool).await.unwrap();
    assert_eq!(triggers, 1);
    let deferred: bool = sqlx::query_scalar("SELECT tgdeferrable AND tginitdeferred FROM pg_trigger WHERE tgrelid='posts'::regclass AND tgname='forum_post_order_version'")
        .fetch_one(&pool).await.unwrap();
    assert!(deferred);
    publish(&pool, school, author, "迁移后已发布正文").await;
    let events: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM forum_outbox WHERE forum_publication_is_current(id)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(events, 2);
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
