use crate::{PgPool, Uuid, database, isolated};

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn deletion_upgrade_repairs_history_and_guards_concurrent_child_writes() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let name = format!("post_lifecycle_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &name).await;
    for migration in database::MIGRATOR.iter().filter(|m| m.version < 18) {
        sqlx::raw_sql(&migration.sql).execute(&pool).await.unwrap();
    }
    let school = Uuid::new_v4();
    let account = Uuid::new_v4();
    let deleted_post = Uuid::new_v4();
    let live_post = Uuid::new_v4();
    let deleted_comment = Uuid::new_v4();
    let live_comment = Uuid::new_v4();
    sqlx::query("INSERT INTO schools(id,name,latitude,longitude) VALUES($1,'删除生命周期',23,113)")
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO accounts(id,username,display_name) VALUES($1,'lifecycle','生命周期用户')",
    )
    .bind(account)
    .execute(&pool)
    .await
    .unwrap();
    for (post, visibility, comment) in [
        (deleted_post, "deleted", deleted_comment),
        (live_post, "visible", live_comment),
    ] {
        sqlx::query("INSERT INTO posts(id,school_id,author_id,title,content,visibility,created_via) VALUES($1,$2,$3,'','历史帖子',$4,'web')")
            .bind(post).bind(school).bind(account).bind(visibility).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content) VALUES($1,$2,$3,$4,'历史评论')")
            .bind(comment).bind(school).bind(post).bind(account).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO post_reactions VALUES($1,$2,$3,'collect')")
            .bind(school)
            .bind(post)
            .bind(account)
            .execute(&pool)
            .await
            .unwrap();
    }
    sqlx::raw_sql(include_str!(
        "../../migrations/0018_post_deletion_lifecycle.sql"
    ))
    .execute(&pool)
    .await
    .unwrap();
    assert_eq!(
        sqlx::query_as::<_, (bool, i64)>("SELECT deleted,revision FROM comments WHERE id=$1")
            .bind(deleted_comment)
            .fetch_one(&pool)
            .await
            .unwrap(),
        (true, 2)
    );
    assert_eq!(
        sqlx::query_as::<_, (bool, i64)>("SELECT deleted,revision FROM comments WHERE id=$1")
            .bind(live_comment)
            .fetch_one(&pool)
            .await
            .unwrap(),
        (false, 1)
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM post_reactions WHERE post_id=$1")
            .bind(deleted_post)
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM post_reactions WHERE post_id=$1")
            .bind(live_post)
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );
    assert!(
        sqlx::query("UPDATE comments SET deleted=false WHERE id=$1")
            .bind(deleted_comment)
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(
        sqlx::query("INSERT INTO post_reactions VALUES($1,$2,$3,'collect')")
            .bind(school)
            .bind(deleted_post)
            .bind(account)
            .execute(&pool)
            .await
            .is_err()
    );

    // Deleting one comment preserves its live replies, per the discussion contract.
    let reply = Uuid::new_v4();
    sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,parent_id,content) VALUES($1,$2,$3,$4,$5,'正常回复')")
        .bind(reply).bind(school).bind(live_post).bind(account).bind(live_comment).execute(&pool).await.unwrap();
    sqlx::query("UPDATE comments SET deleted=true WHERE id=$1")
        .bind(live_comment)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        !sqlx::query_scalar::<_, bool>("SELECT deleted FROM comments WHERE id=$1")
            .bind(reply)
            .fetch_one(&pool)
            .await
            .unwrap()
    );

    let mut deletion = pool.begin().await.unwrap();
    let blocker: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&mut *deletion)
        .await
        .unwrap();
    sqlx::query("UPDATE posts SET visibility='deleted' WHERE id=$1")
        .bind(live_post)
        .execute(&mut *deletion)
        .await
        .unwrap();
    let writer_pool = pool.clone();
    let writer = tokio::spawn(async move {
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content) VALUES($1,$2,$3,$4,'并发评论')")
            .bind(Uuid::new_v4()).bind(school).bind(live_post).bind(account).execute(&writer_pool).await
    });
    let mut waiting = false;
    for _ in 0..100 {
        waiting = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)))",
        )
        .bind(blocker)
        .fetch_one(&pool)
        .await
        .unwrap();
        if waiting {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert!(waiting, "dependent writer must wait on the deleting post");
    deletion.commit().await.unwrap();
    let error = tokio::time::timeout(std::time::Duration::from_secs(5), writer)
        .await
        .unwrap()
        .unwrap()
        .unwrap_err();
    assert_eq!(
        error.as_database_error().unwrap().constraint(),
        Some("live_post_dependent")
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM comments WHERE post_id=$1 AND NOT deleted"
        )
        .bind(live_post)
        .fetch_one(&pool)
        .await
        .unwrap(),
        0
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM post_reactions WHERE post_id=$1")
            .bind(live_post)
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {name} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
