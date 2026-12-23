use super::Fixture;
use crate::{Body, Request, StatusCode, Uuid, Value, json, to_bytes};
use linjian_api::business::Error;
use linjian_api::business::SessionKind;
use linjian_api::community::domain::account_notifications::AccountNotificationQuery;
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use tower::ServiceExt;

async fn insert_school_notice(fixture: &Fixture, owner: Uuid, school: Uuid, kind: &str) -> Uuid {
    let notice = Uuid::new_v4();
    sqlx::query("INSERT INTO notifications(id,account_id,school_id,kind) VALUES($1,$2,$3,$4)")
        .bind(notice)
        .bind(owner)
        .bind(school)
        .bind(kind)
        .execute(&fixture.pool)
        .await
        .unwrap();
    notice
}

async fn insert_account_notice(fixture: &Fixture) -> Uuid {
    let notice = Uuid::new_v4();
    let request = Uuid::new_v4();
    let payload = json!({"version":1,"request_id":request,"status":"rejected","reason_code":"review_rejected","to_school_id":fixture.schools[1],"to_school_name":"目标学校","closed_at":"2026-12-04T00:00:00Z"});
    sqlx::query("INSERT INTO notifications(id,account_id,scope,kind,object_id,payload) VALUES($1,$2,'account','school_change_result',$3,$4)")
        .bind(notice).bind(fixture.applicant.id).bind(request).bind(payload).execute(&fixture.pool).await.unwrap();
    notice
}

async fn read_at(fixture: &Fixture, notice: Uuid) -> Option<chrono::DateTime<chrono::Utc>> {
    sqlx::query_scalar("SELECT read_at FROM notifications WHERE id=$1")
        .bind(notice)
        .fetch_one(&fixture.pool)
        .await
        .unwrap()
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn delete_hides_only_visible_owned_notifications_and_preserves_history() {
    let fixture = Fixture::new().await;
    let school = fixture.schools[0];
    let owner = fixture.applicant.id;
    let unread = insert_school_notice(&fixture, owner, school, "like").await;
    let read = insert_school_notice(&fixture, owner, school, "follow").await;
    let other_school = insert_school_notice(&fixture, owner, fixture.schools[1], "like").await;
    let other_owner = insert_school_notice(&fixture, fixture.reviewer.id, school, "like").await;
    let account_result = insert_account_notice(&fixture).await;
    let community = &fixture.app.community.account_notifications;
    community
        .read_account_notification(&fixture.applicant, read)
        .await
        .unwrap();
    let original_read = read_at(&fixture, read).await;
    assert_eq!(
        community
            .account_notification_summary(&fixture.applicant)
            .await
            .unwrap()
            .unread_count,
        2
    );

    let expected: Value = serde_json::from_str(include_str!(
        "../../../api-contract/fixtures/account-notifications-delete.json"
    ))
    .unwrap();
    let router = linjian_api::http::app_router(fixture.app.clone());
    for (id, suffix, body, expected_status) in [
        (unread, "?school=other", "", StatusCode::BAD_REQUEST),
        (unread, "", "{}", StatusCode::UNPROCESSABLE_ENTITY),
        (unread, "", "", StatusCode::OK),
        (unread, "", "", StatusCode::OK),
        (read, "", "", StatusCode::OK),
        (other_school, "", "", StatusCode::OK),
        (other_owner, "", "", StatusCode::OK),
        (Uuid::new_v4(), "", "", StatusCode::OK),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .method("DELETE")
                    .uri(format!("/api/v1/miniapp/notifications/{id}{suffix}"))
                    .header("authorization", format!("Bearer {}", fixture.token))
                    .header("content-type", "application/vnd.api+json")
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), expected_status);
        if expected_status == StatusCode::OK {
            assert_eq!(response.headers()["cache-control"], "private, no-store");
            let actual: Value =
                serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                    .unwrap();
            assert_eq!(actual, expected);
        }
    }
    let rows = community
        .account_notifications(&fixture.applicant, Default::default())
        .await
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["id"], json!(account_result));
    assert!(rows[0].get("deleted_at").is_none());
    assert!(
        fixture
            .app
            .community
            .notifications
            .notifications(&fixture.applicant, school, Default::default())
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        fixture
            .app
            .community
            .notifications
            .notification_summary(&fixture.applicant, school)
            .await
            .unwrap()
            .unread_count,
        0
    );
    assert_eq!(
        community
            .account_notification_summary(&fixture.applicant)
            .await
            .unwrap()
            .unread_count,
        1
    );
    assert!(matches!(
        community
            .read_account_notification(&fixture.applicant, unread)
            .await,
        Err(Error::NotFound)
    ));
    fixture
        .app
        .community
        .notifications
        .read(&fixture.applicant, school, unread)
        .await
        .unwrap();
    community
        .read_all_account_notifications(&fixture.applicant)
        .await
        .unwrap();
    assert_eq!(read_at(&fixture, unread).await, None);
    assert_eq!(read_at(&fixture, read).await, original_read);

    sqlx::query("UPDATE accounts SET bound_school_id=NULL WHERE id=$1")
        .bind(owner)
        .execute(&fixture.pool)
        .await
        .unwrap();
    community
        .delete_account_notification(&fixture.applicant, account_result)
        .await
        .unwrap();
    sqlx::query("INSERT INTO notifications(id,account_id,scope,kind,object_id,payload) SELECT $1,account_id,scope,kind,object_id,payload FROM notifications WHERE id=$2 ON CONFLICT DO NOTHING")
        .bind(Uuid::new_v4()).bind(account_result).execute(&fixture.pool).await.unwrap();
    assert!(
        community
            .account_notifications(&fixture.applicant, Default::default())
            .await
            .unwrap()
            .is_empty()
    );
    let mut deleted =
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM notifications WHERE deleted_at IS NOT NULL")
            .fetch_all(&fixture.pool)
            .await
            .unwrap();
    let mut expected_deleted = vec![unread, read, account_result];
    deleted.sort_unstable();
    expected_deleted.sort_unstable();
    assert_eq!(deleted, expected_deleted);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn follow_notifications_resolve_current_school_visible_nicknames() {
    let fixture = Fixture::new().await;
    let school = fixture.schools[0];
    let follower_id = linjian_api::miniapp_users::north::local::register(
        &linjian_api::miniapp_users::south::adapter::postgres::Repository(fixture.pool.clone()),
        "test-app",
        "test-follower",
    )
    .await
    .unwrap();
    let (token, follower) = IdentityRepository(fixture.app.pool.clone())
        .session(follower_id, SessionKind::Miniapp, None)
        .await
        .unwrap();
    fixture
        .app
        .school_member_binding
        .bind(&follower, school)
        .await
        .unwrap();
    let follower = IdentityRepository(fixture.app.pool.clone())
        .authenticate(&token, SessionKind::Miniapp)
        .await
        .unwrap();
    let community = &fixture.app.community.account_notifications;
    sqlx::query("UPDATE miniapp_users SET nickname='小林' WHERE account_id=$1")
        .bind(follower_id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    fixture
        .app
        .community
        .interaction
        .follow(&follower, school, fixture.applicant.id, true)
        .await
        .unwrap();
    let router = linjian_api::http::app_router(fixture.app.clone());
    let response = router
        .oneshot(
            Request::builder()
                .uri("/api/v1/miniapp/notifications?kind=follow")
                .header("authorization", format!("Bearer {}", fixture.token))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let document: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap()).unwrap();
    assert_eq!(
        document["data"][0]["attributes"]["follow_actor"],
        json!({"id": follower_id, "nickname": "小林"})
    );
    let notice_id = document["data"][0]["id"].as_str().unwrap().parse().unwrap();

    let old_notice = insert_school_notice(&fixture, fixture.applicant.id, school, "follow").await;
    let cross_school =
        insert_school_notice(&fixture, fixture.applicant.id, fixture.schools[1], "follow").await;
    sqlx::query("UPDATE notifications SET object_id=$1 WHERE id=$2")
        .bind(follower_id)
        .bind(cross_school)
        .execute(&fixture.pool)
        .await
        .unwrap();
    sqlx::query("UPDATE miniapp_users SET nickname='林同学' WHERE account_id=$1")
        .bind(follower_id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let query = AccountNotificationQuery {
        kind: Some("follow".into()),
        ..Default::default()
    };
    assert!(
        community
            .account_notifications(&follower, query.clone())
            .await
            .unwrap()
            .is_empty()
    );
    let rows = community
        .account_notifications(&fixture.applicant, query.clone())
        .await
        .unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["id"], json!(old_notice));
    assert_eq!(rows[0]["follow_actor"], Value::Null);
    assert_eq!(
        rows[1]["follow_actor"],
        json!({"id": follower_id, "nickname": "林同学"})
    );

    sqlx::query(
        "UPDATE school_memberships SET role='revoked' WHERE account_id=$1 AND school_id=$2",
    )
    .bind(follower_id)
    .bind(school)
    .execute(&fixture.pool)
    .await
    .unwrap();
    let rows = community
        .account_notifications(&fixture.applicant, query)
        .await
        .unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[1].get("follow_actor"), Some(&Value::Null));
    community
        .read_account_notification(&fixture.applicant, notice_id)
        .await
        .unwrap();
    assert!(read_at(&fixture, notice_id).await.is_some());
    let summary = community
        .account_notification_summary(&fixture.applicant)
        .await
        .unwrap();
    assert_eq!(summary.follow, 1);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn bulk_read_enforces_visible_scope_and_jsonapi_contract_across_all_pages() {
    let fixture = Fixture::new().await;
    let owner = fixture.applicant.id;
    let school = fixture.schools[0];
    let mut visible = vec![insert_account_notice(&fixture).await];
    for index in 0..45 {
        visible.push(
            insert_school_notice(
                &fixture,
                owner,
                school,
                if index % 2 == 0 { "follow" } else { "legacy" },
            )
            .await,
        );
    }
    let excluded = [
        insert_school_notice(&fixture, owner, fixture.schools[1], "follow").await,
        insert_school_notice(&fixture, fixture.reviewer.id, school, "follow").await,
        insert_school_notice(&fixture, owner, school, "comment").await,
        insert_school_notice(&fixture, owner, school, "moderation").await,
    ];
    let previously_read = visible[1];
    fixture
        .app
        .community
        .account_notifications
        .read_account_notification(&fixture.applicant, previously_read)
        .await
        .unwrap();
    let first = read_at(&fixture, previously_read).await;
    let outbox: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert!(matches!(
        fixture
            .app
            .community
            .account_notifications
            .read_all_account_notifications(&fixture.reviewer)
            .await,
        Err(Error::Forbidden)
    ));
    let router = linjian_api::http::app_router(fixture.app.clone());
    for (suffix, body, expected) in [
        ("?school_id=other", "", StatusCode::BAD_REQUEST),
        ("?kind=comment&kind=like", "", StatusCode::BAD_REQUEST),
        ("", "{}", StatusCode::UNPROCESSABLE_ENTITY),
        ("", "{\"data\":null}", StatusCode::UNPROCESSABLE_ENTITY),
        ("", "", StatusCode::OK),
        ("", "", StatusCode::OK),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/v1/miniapp/notifications/read-all{suffix}"))
                    .header("authorization", format!("Bearer {}", fixture.token))
                    .header("content-type", "application/vnd.api+json")
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), expected);
        if expected == StatusCode::OK {
            assert_eq!(response.headers()["cache-control"], "private, no-store");
            assert_eq!(
                response.headers()["content-type"],
                "application/vnd.api+json"
            );
            let actual: Value =
                serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                    .unwrap();
            let expected: Value = serde_json::from_str(include_str!(
                "../../../api-contract/fixtures/account-notifications-read-all.json"
            ))
            .unwrap();
            assert_eq!(actual, expected);
        } else {
            assert!(read_at(&fixture, visible[2]).await.is_none());
        }
    }
    for notice in visible {
        assert!(read_at(&fixture, notice).await.is_some());
    }
    for notice in excluded {
        assert!(read_at(&fixture, notice).await.is_none());
    }
    assert_eq!(read_at(&fixture, previously_read).await, first);
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(count, 50);
    let summary = fixture
        .app
        .community
        .account_notifications
        .account_notification_summary(&fixture.applicant)
        .await
        .unwrap();
    assert_eq!(summary.unread_count, 0);
    let after: i64 = sqlx::query_scalar("SELECT count(*) FROM forum_outbox")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(outbox, after);
    let response = router
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/miniapp/notifications/read-all")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn bulk_read_keeps_account_results_when_school_access_is_lost() {
    let fixture = Fixture::new().await;
    let school_notice =
        insert_school_notice(&fixture, fixture.applicant.id, fixture.schools[0], "follow").await;
    for unavailable in [false, true] {
        let account_notice = insert_account_notice(&fixture).await;
        if unavailable {
            sqlx::query("UPDATE schools SET active=false WHERE id=$1")
                .bind(fixture.schools[0])
                .execute(&fixture.pool)
                .await
                .unwrap();
        } else {
            sqlx::query(
                "UPDATE school_memberships SET role='revoked' WHERE school_id=$1 AND account_id=$2",
            )
            .bind(fixture.schools[0])
            .bind(fixture.applicant.id)
            .execute(&fixture.pool)
            .await
            .unwrap();
        }
        fixture
            .app
            .community
            .account_notifications
            .read_all_account_notifications(&fixture.applicant)
            .await
            .unwrap();
        assert!(read_at(&fixture, account_notice).await.is_some());
        assert!(read_at(&fixture, school_notice).await.is_none());
    }
    sqlx::query("UPDATE accounts SET bound_school_id=NULL WHERE id=$1")
        .bind(fixture.applicant.id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let (_, unbound) = IdentityRepository(fixture.app.pool.clone())
        .session(
            fixture.applicant.id,
            linjian_api::business::SessionKind::Miniapp,
            None,
        )
        .await
        .unwrap();
    let account_notice = insert_account_notice(&fixture).await;
    fixture
        .app
        .community
        .account_notifications
        .read_all_account_notifications(&unbound)
        .await
        .unwrap();
    assert!(read_at(&fixture, account_notice).await.is_some());
    assert!(read_at(&fixture, school_notice).await.is_none());
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn bulk_read_rolls_back_atomically_on_update_failure() {
    let fixture = Fixture::new().await;
    let first =
        insert_school_notice(&fixture, fixture.applicant.id, fixture.schools[0], "follow").await;
    let second = insert_account_notice(&fixture).await;
    sqlx::raw_sql("CREATE FUNCTION reject_bulk_read() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.scope='account' THEN RAISE EXCEPTION 'synthetic bulk failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_bulk_read BEFORE UPDATE ON notifications FOR EACH ROW EXECUTE FUNCTION reject_bulk_read();")
        .execute(&fixture.pool).await.unwrap();
    assert!(
        fixture
            .app
            .community
            .account_notifications
            .read_all_account_notifications(&fixture.applicant)
            .await
            .is_err()
    );
    assert!(read_at(&fixture, first).await.is_none());
    assert!(read_at(&fixture, second).await.is_none());
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn bulk_read_excludes_notifications_inserted_after_the_update_snapshot() {
    let fixture = Fixture::new().await;
    let first =
        insert_school_notice(&fixture, fixture.applicant.id, fixture.schools[0], "follow").await;
    let lock_key = (Uuid::new_v4().as_u128() & 0x7fff_ffff) as i32;
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!("CREATE FUNCTION pause_bulk_read() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(31514,{lock_key}); RETURN NEW; END $$; CREATE TRIGGER pause_bulk_read BEFORE UPDATE ON notifications FOR EACH ROW EXECUTE FUNCTION pause_bulk_read();")))
        .execute(&fixture.pool).await.unwrap();
    let mut blocker = fixture.pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(31514,$1)")
        .bind(lock_key)
        .execute(&mut *blocker)
        .await
        .unwrap();
    let service = fixture.app.community.account_notifications.clone();
    let actor = fixture.applicant.clone();
    let batch = tokio::spawn(async move { service.read_all_account_notifications(&actor).await });
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let waiting: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=31514 AND objid=$1::bigint::oid AND NOT granted)")
                .bind(i64::from(lock_key)).fetch_one(&fixture.pool).await.unwrap();
            if waiting { break; }
            tokio::task::yield_now().await;
        }
    }).await.unwrap();
    let mut incoming = fixture.pool.begin().await.unwrap();
    sqlx::query("SET CONSTRAINTS ALL DEFERRED")
        .execute(&mut *incoming)
        .await
        .unwrap();
    let late = Uuid::new_v4();
    sqlx::query("INSERT INTO notifications(id,account_id,school_id,kind,created_at) VALUES($1,$2,$3,'follow',now()-interval '1 day')")
        .bind(late).bind(fixture.applicant.id).bind(fixture.schools[0]).execute(&mut *incoming).await.unwrap();
    blocker.commit().await.unwrap();
    batch.await.unwrap().unwrap();
    incoming.commit().await.unwrap();
    assert!(read_at(&fixture, first).await.is_some());
    assert!(read_at(&fixture, late).await.is_none());
    fixture.close().await;
}
