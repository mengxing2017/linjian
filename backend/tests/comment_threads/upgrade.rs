use crate::{PgPool, Uuid, database, isolated};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn historical_thread_upgrade_preserves_parents_and_notifications_and_rejects_invalid_chains()
{
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    for invalid in ["valid", "cycle", "cross_post"] {
        let name = format!("forum_comment_upgrade_{}", Uuid::new_v4().simple());
        let pool = isolated(&admin, &name).await;
        for migration in database::MIGRATOR.iter().filter(|m| m.version < 13) {
            sqlx::raw_sql(&migration.sql).execute(&pool).await.unwrap();
        }
        let school = Uuid::new_v4();
        let author = Uuid::new_v4();
        let post = Uuid::new_v4();
        let foreign = Uuid::new_v4();
        sqlx::query("INSERT INTO schools(id,name,latitude,longitude) VALUES($1,'历史校',23,113)")
            .bind(school)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO accounts(id,username,display_name) VALUES($1,'historical','历史作者')",
        )
        .bind(author)
        .execute(&pool)
        .await
        .unwrap();
        for id in [post, foreign] {
            sqlx::query("INSERT INTO posts(id,school_id,author_id,title,content,created_via) VALUES($1,$2,$3,'历史帖子','正文','web')").bind(id).bind(school).bind(author).execute(&pool).await.unwrap();
        }
        let root = Uuid::new_v4();
        let child = Uuid::new_v4();
        let grandchild = Uuid::new_v4();
        for (id, parent) in [(root, None), (child, Some(root)), (grandchild, Some(child))] {
            sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,parent_id,content,audit_status) VALUES($1,$2,$3,$4,$5,'历史评论','approved')")
                .bind(id).bind(school).bind(post).bind(author).bind(parent).execute(&pool).await.unwrap();
        }
        sqlx::query("INSERT INTO notifications(id,school_id,account_id,kind,object_id) VALUES($1,$2,$3,'comment',$4)")
            .bind(Uuid::new_v4()).bind(school).bind(author).bind(child).execute(&pool).await.unwrap();
        if invalid == "cycle" {
            sqlx::query("UPDATE comments SET parent_id=$1 WHERE id=$2")
                .bind(grandchild)
                .bind(root)
                .execute(&pool)
                .await
                .unwrap();
        } else if invalid == "cross_post" {
            sqlx::query("UPDATE comments SET post_id=$1 WHERE id=$2")
                .bind(foreign)
                .bind(child)
                .execute(&pool)
                .await
                .unwrap();
        }
        let mut tx = pool.begin().await.unwrap();
        let migrated = sqlx::raw_sql(include_str!("../../migrations/0013_comment_threads.sql"))
            .execute(&mut *tx)
            .await;
        if invalid == "valid" {
            migrated.unwrap();
            tx.commit().await.unwrap();
            let parents: Vec<(Uuid, Option<Uuid>, Uuid)> =
                sqlx::query_as("SELECT id,parent_id,root_id FROM comments ORDER BY id")
                    .fetch_all(&pool)
                    .await
                    .unwrap();
            assert!(parents.contains(&(root, None, root)));
            assert!(parents.contains(&(child, Some(root), root)));
            assert!(parents.contains(&(grandchild, Some(child), root)));
            let ledger: Vec<(Uuid, Uuid)> =
                sqlx::query_as("SELECT comment_id,account_id FROM comment_notification_deliveries")
                    .fetch_all(&pool)
                    .await
                    .unwrap();
            assert_eq!(ledger, vec![(child, author)]);
        } else {
            assert!(
                migrated
                    .unwrap_err()
                    .to_string()
                    .contains("Invalid comment parent chains")
            );
            tx.rollback().await.unwrap();
            assert!(!sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='comments' AND column_name='root_id')").fetch_one(&pool).await.unwrap());
        }
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM notifications")
                .fetch_one(&pool)
                .await
                .unwrap(),
            1
        );
        pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {name} CASCADE"))
            .execute(&admin)
            .await
            .unwrap();
    }
}
