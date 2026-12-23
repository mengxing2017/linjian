use crate::{PgPool, SchoolFixtures, Uuid, Value, bootstrap, database, isolated};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use linjian_api::{
    business::{Error, SessionKind},
    direct_messages::domain::*,
};

fn id(value: &Value) -> Uuid {
    value["id"].as_str().unwrap().parse().unwrap()
}
fn draft(value: &str) -> SendText {
    SendText {
        text: value.into(),
        client_message_id: Uuid::new_v4(),
    }
}

#[tokio::test]
#[ignore = "requires an explicit isolated LINJIAN_TEST_DATABASE_URL"]
async fn direct_messages_permissions_idempotency_epochs_official_and_retention() {
    let admin = PgPool::connect(
        &std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required"),
    )
    .await
    .unwrap();
    let schema = format!("forum_dm_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    database::migrate(&pool).await.unwrap();
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    let root = app
        .managed_accounts
        .bootstrap("dm-admin", "私信管理员", "test-password-at-least-12", true)
        .await
        .unwrap();
    let (admin_token, manager) = IdentityRepository(app.pool.clone())
        .session(
            root,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    let school = id(&app
        .schools
        .create(
            &manager,
            "私信测试校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap());
    let other = id(&app
        .schools
        .create(
            &manager,
            "另一所学校",
            23.1,
            113.3,
            ["广东省", "广州市", "天河区"],
        )
        .await
        .unwrap());
    let mut members = vec![];
    for name in ["dm-alice", "dm-bob", "dm-third"] {
        let user = app
            .managed_accounts
            .bootstrap(name, name, "test-password-at-least-12", false)
            .await
            .unwrap();
        sqlx::query("INSERT INTO miniapp_users(account_id,nickname,default_avatar_key) VALUES($1,$2,'student-v1-07')").bind(user).bind(name).execute(&pool).await.unwrap();
        sqlx::query(
            "INSERT INTO miniapp_identities(app_id,openid,account_id) VALUES('fixture-dm',$1,$2)",
        )
        .bind(name)
        .bind(user)
        .execute(&pool)
        .await
        .unwrap();
        app.grant(&manager, school, user, "member").await.unwrap();
        sqlx::query("UPDATE accounts SET bound_school_id=$2 WHERE id=$1")
            .bind(user)
            .bind(school)
            .execute(&pool)
            .await
            .unwrap();
        members.push(
            IdentityRepository(app.pool.clone())
                .session(user, SessionKind::Miniapp, None)
                .await
                .unwrap(),
        );
    }
    let (token, alice) = &members[0];
    let (_, bob) = &members[1];
    let (_, third) = &members[2];

    let unavailable = app
        .dm_conversations
        .execute(alice, ConversationsCommand::Create(bob.id))
        .await;
    assert!(
        matches!(
            unavailable,
            Err(Error::DirectMessage("mutual_follow_required"))
        ),
        "{unavailable:?}"
    );
    app.community
        .interaction
        .follow(alice, school, bob.id, true)
        .await
        .unwrap();
    assert!(
        app.dm_conversations
            .execute(alice, ConversationsCommand::Create(bob.id))
            .await
            .is_err()
    );
    app.community
        .interaction
        .follow(bob, school, alice.id, true)
        .await
        .unwrap();
    let relation = app
        .dm_relationships
        .execute(alice, RelationshipsCommand::Relationship(school, bob.id))
        .await
        .unwrap();
    assert_eq!(relation["is_mutual"], true);
    assert_eq!(relation["can_message"], true);
    let relationships = app
        .dm_relationships
        .execute(
            alice,
            RelationshipsCommand::Relationships(
                school,
                Query {
                    kind: Some("mutual".into()),
                    ..Default::default()
                },
            ),
        )
        .await
        .unwrap();
    assert_eq!(relationships["items"].as_array().unwrap().len(), 1);
    let (first, second) = tokio::join!(
        app.dm_conversations
            .execute(alice, ConversationsCommand::Create(bob.id)),
        app.dm_conversations
            .execute(bob, ConversationsCommand::Create(alice.id))
    );
    let conversation = id(&first.unwrap());
    assert_eq!(id(&second.unwrap()), conversation);
    assert!(matches!(
        app.dm_conversations
            .execute(
                third,
                ConversationsCommand::Messages(conversation, Query::default())
            )
            .await,
        Err(Error::NotFound)
    ));
    assert!(
        app.dm_conversations
            .execute(
                &manager,
                ConversationsCommand::Messages(conversation, Query::default())
            )
            .await
            .is_err()
    );
    let outgoing = draft(" 你好\r\n<img src=x>😀 ");
    let sent = app
        .dm_conversations
        .execute(
            alice,
            ConversationsCommand::Send(conversation, outgoing.clone()),
        )
        .await
        .unwrap();
    assert_eq!(sent["seq"], 1);
    assert_eq!(sent["text"], "你好\n<img src=x>😀");
    assert!(sent.get("operator_account_id").is_none());
    let moderation_query = || ModerationQuery {
        participant_keyword: None,
        school_id: None,
        account_id: Some(alice.id),
        kind: None,
        updated_from: None,
        updated_to: None,
        cursor: None,
    };
    let review = || ModerationView {
        reason: Some("核查涉嫌违规的私信".into()),
        review_id: None,
        before_seq: None,
    };
    assert!(matches!(
        app.dm_moderator_access
            .execute(
                &manager,
                ModeratorAccessCommand::ModerationList(None, moderation_query())
            )
            .await,
        Err(Error::Forbidden)
    ));
    app.dm_moderator_access
        .execute(
            &manager,
            ModeratorAccessCommand::SetModerator(manager.id, ModeratorGrant { can_view: true }),
        )
        .await
        .unwrap();
    let scoped_admin = app
        .managed_accounts
        .bootstrap(
            "dm-school-admin",
            "学校监管员",
            "test-password-at-least-12",
            false,
        )
        .await
        .unwrap();
    for managed_school in [school, other] {
        app.grant(&manager, managed_school, scoped_admin, "admin")
            .await
            .unwrap();
    }
    let (school_admin_token, school_manager) = IdentityRepository(app.pool.clone())
        .session(
            scoped_admin,
            SessionKind::AdminBrowser,
            Some("http://localhost:5173"),
        )
        .await
        .unwrap();
    assert!(matches!(
        app.dm_moderator_access
            .execute(
                &school_manager,
                ModeratorAccessCommand::ModerationList(Some(school), moderation_query())
            )
            .await,
        Err(Error::Forbidden)
    ));
    sqlx::query("INSERT INTO school_member_permission_overrides(school_id,account_id,permission_key,effect,updated_by) SELECT managed_school,$2,'content.direct_message.read','allow',$3 FROM unnest($1::uuid[]) AS managed_school")
        .bind(vec![school, other]).bind(scoped_admin).bind(manager.id).execute(&pool).await.unwrap();
    let listed = app
        .dm_moderator_access
        .execute(
            &school_manager,
            ModeratorAccessCommand::ModerationList(Some(school), moderation_query()),
        )
        .await
        .unwrap();
    assert_eq!(id(&listed["items"][0]), conversation);
    assert!(listed["items"][0].get("text").is_none());
    assert_eq!(listed["items"][0]["school_name"], "私信测试校");
    let participants = listed["items"][0]["participants"].as_array().unwrap();
    assert_eq!(participants.len(), 2);
    assert_eq!(
        participants[0]["principal_id"],
        listed["items"][0]["low_account_id"]
    );
    assert_eq!(
        participants[1]["principal_id"],
        listed["items"][0]["high_account_id"]
    );
    assert_eq!(
        participants[1]["avatar_url"],
        "/api/v1/miniapp/default-avatar-assets/student-v1-07"
    );
    for (managed_school, keyword, count) in [
        (school, " DM-BOB ", 1),
        (school, "%", 0),
        (other, "dm-bob", 0),
    ] {
        let filtered = app
            .dm_moderator_access
            .execute(
                &school_manager,
                ModeratorAccessCommand::ModerationList(
                    Some(managed_school),
                    ModerationQuery {
                        participant_keyword: Some(keyword.into()),
                        ..moderation_query()
                    },
                ),
            )
            .await
            .unwrap();
        assert_eq!(filtered["items"].as_array().unwrap().len(), count);
    }
    assert!(matches!(
        app.dm_moderator_access
            .execute(
                &school_manager,
                ModeratorAccessCommand::ModerationView(Some(other), conversation, review())
            )
            .await,
        Err(Error::NotFound)
    ));
    let mut fence = pool.begin().await.unwrap();
    sqlx::query("SELECT enabled FROM dm_settings WHERE singleton FOR SHARE")
        .execute(&mut *fence)
        .await
        .unwrap();
    let close = app.dm_settings.execute(
        &manager,
        SettingsCommand::ChangeSettings(SettingsChange {
            enabled: false,
            revision: 0,
            include_prior_history: None,
        }),
    );
    tokio::pin!(close);
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(50), &mut close)
            .await
            .is_err()
    );
    fence.commit().await.unwrap();
    let closed = close.await.unwrap();
    assert_eq!(closed["revision"], 1);
    assert_eq!(
        app.dm_settings
            .execute(alice, SettingsCommand::Availability)
            .await
            .unwrap()["enabled"],
        false
    );
    assert!(matches!(
        app.dm_conversations
            .execute(
                alice,
                ConversationsCommand::Send(conversation, outgoing.clone())
            )
            .await,
        Err(Error::DirectMessage("direct_messages_disabled"))
    ));
    assert!(matches!(
        app.dm_conversations
            .execute(
                alice,
                ConversationsCommand::Messages(conversation, Query::default())
            )
            .await,
        Err(Error::DirectMessage("direct_messages_disabled"))
    ));
    assert_eq!(
        app.dm_conversations
            .execute(alice, ConversationsCommand::List(Query::default()))
            .await
            .unwrap()["items"],
        serde_json::json!([])
    );
    let relation = app
        .dm_relationships
        .execute(alice, RelationshipsCommand::Relationship(school, bob.id))
        .await
        .unwrap();
    assert_eq!(relation["can_message"], false);
    let expected_avatar = format!(
        "/api/v1/schools/{school}/community-users/{}/avatar?v=student-v1-07",
        bob.id
    );
    assert_eq!(relation["avatar_url"], expected_avatar);
    let following = app
        .dm_relationships
        .execute(
            alice,
            RelationshipsCommand::Relationships(
                school,
                Query {
                    kind: Some("following".into()),
                    ..Default::default()
                },
            ),
        )
        .await
        .unwrap();
    assert_eq!(following["items"][0]["avatar_url"], expected_avatar);
    assert_eq!(following["items"][0]["can_message"], false);
    let (mime, bytes) = app
        .community_avatars
        .user_avatar(alice, school, bob.id, "student-v1-07")
        .await
        .unwrap();
    assert_eq!(mime, "image/png");
    assert!(bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
    assert!(matches!(
        app.dm_settings
            .execute(&school_manager, SettingsCommand::Settings)
            .await,
        Err(Error::Forbidden)
    ));
    let history = app
        .dm_moderator_access
        .execute(
            &school_manager,
            ModeratorAccessCommand::ModerationView(Some(school), conversation, review()),
        )
        .await
        .unwrap();
    assert_eq!(history["messages"][0]["text"], sent["text"]);
    assert_eq!(history["participants"], listed["items"][0]["participants"]);
    let history = app
        .dm_moderator_access
        .execute(
            &manager,
            ModeratorAccessCommand::ModerationView(None, conversation, review()),
        )
        .await
        .unwrap();
    assert_eq!(history["messages"][0]["text"], sent["text"]);
    let audited: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE object_id=$1 AND action='dm.moderation.open'",
    )
    .bind(conversation)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audited, 2);
    let older = app
        .dm_moderator_access
        .execute(
            &manager,
            ModeratorAccessCommand::ModerationView(
                None,
                conversation,
                ModerationView {
                    review_id: Some(history["review_id"].as_str().unwrap().parse().unwrap()),
                    before_seq: Some(1),
                    reason: None,
                },
            ),
        )
        .await
        .unwrap();
    assert_eq!(older["messages"], serde_json::json!([]));
    assert_eq!(older["participants"], history["participants"]);
    let pages: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE object_id=$1 AND action='dm.moderation.page'",
    )
    .bind(conversation)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(pages, 1);
    assert!(matches!(
        app.dm_settings
            .execute(
                &manager,
                SettingsCommand::ChangeSettings(SettingsChange {
                    enabled: true,
                    revision: 0,
                    include_prior_history: None
                })
            )
            .await,
        Err(Error::Conflict)
    ));
    app.dm_settings
        .execute(
            &manager,
            SettingsCommand::ChangeSettings(SettingsChange {
                enabled: true,
                revision: 1,
                include_prior_history: None,
            }),
        )
        .await
        .unwrap();
    assert_eq!(
        app.dm_conversations
            .execute(alice, ConversationsCommand::Summary)
            .await
            .unwrap()["unread_count"],
        0
    );
    sqlx::query("UPDATE miniapp_users SET status='banned' WHERE account_id=$1")
        .bind(bob.id)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        app.dm_conversations
            .execute(
                alice,
                ConversationsCommand::Messages(conversation, Query::default())
            )
            .await
            .is_ok()
    );
    assert!(
        app.dm_conversations
            .execute(
                alice,
                ConversationsCommand::Send(conversation, draft("封禁不可新发"))
            )
            .await
            .is_err()
    );
    assert!(
        app.dm_conversations
            .execute(
                bob,
                ConversationsCommand::Messages(conversation, Query::default())
            )
            .await
            .is_err()
    );
    sqlx::query("UPDATE miniapp_users SET status='normal' WHERE account_id=$1")
        .bind(bob.id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        app.dm_conversations
            .execute(bob, ConversationsCommand::Summary)
            .await
            .unwrap()["unread_count"],
        1
    );
    app.community
        .account_notifications
        .read_all_account_notifications(bob)
        .await
        .unwrap();
    assert_eq!(
        app.dm_conversations
            .execute(bob, ConversationsCommand::Summary)
            .await
            .unwrap()["unread_count"],
        1
    );
    let before_mute = app
        .dm_conversations
        .execute(bob, ConversationsCommand::Summary)
        .await
        .unwrap();
    app.dm_conversations
        .execute(bob, ConversationsCommand::Preferences(conversation, true))
        .await
        .unwrap();
    let summary = app
        .dm_conversations
        .execute(bob, ConversationsCommand::Summary)
        .await
        .unwrap();
    assert_eq!(summary["unread_count"], 1);
    assert_eq!(summary["reminder_count"], 0);
    assert_eq!(summary["version"].as_str().unwrap().len(), 64);
    assert_ne!(summary["version"], before_mute["version"]);
    assert_eq!(
        summary,
        app.dm_conversations
            .execute(bob, ConversationsCommand::Summary)
            .await
            .unwrap()
    );
    let replay = app
        .dm_conversations
        .execute(
            alice,
            ConversationsCommand::Send(conversation, outgoing.clone()),
        )
        .await
        .unwrap();
    assert_eq!(id(&replay), id(&sent));
    assert_eq!(replay["replayed"], true);
    let mut conflicting = outgoing.clone();
    conflicting.text = "另一段正文".into();
    assert!(matches!(
        app.dm_conversations
            .execute(alice, ConversationsCommand::Send(conversation, conflicting))
            .await,
        Err(Error::DirectMessage("idempotency_conflict"))
    ));
    assert!(
        app.dm_conversations
            .execute(bob, ConversationsCommand::Read(conversation, 999))
            .await
            .is_err()
    );
    app.dm_conversations
        .execute(bob, ConversationsCommand::Read(conversation, 1))
        .await
        .unwrap();
    let report = app
        .dm_reports
        .execute(
            bob,
            ReportsCommand::Report(Report {
                message_id: id(&sent),
                reason: "测试举报".into(),
            }),
        )
        .await
        .unwrap();
    assert!(
        app.dm_reports
            .execute(
                third,
                ReportsCommand::Report(Report {
                    message_id: id(&sent),
                    reason: "越权举报".into()
                })
            )
            .await
            .is_err()
    );
    app.dm_relationships
        .execute(alice, RelationshipsCommand::Block(school, bob.id, true))
        .await
        .unwrap();
    assert!(
        app.dm_conversations
            .execute(
                bob,
                ConversationsCommand::Send(conversation, draft("已屏蔽不可发"))
            )
            .await
            .is_err()
    );
    assert_eq!(
        app.dm_relationships
            .execute(alice, RelationshipsCommand::Relationship(school, bob.id))
            .await
            .unwrap()["is_mutual"],
        true
    );
    app.dm_relationships
        .execute(alice, RelationshipsCommand::Block(school, bob.id, false))
        .await
        .unwrap();
    let mut revocation = pool.begin().await.unwrap();
    let mut ordered = [alice.id, bob.id];
    ordered.sort();
    for account in ordered {
        sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
            .bind(account)
            .execute(&mut *revocation)
            .await
            .unwrap();
    }
    sqlx::query("DELETE FROM follows WHERE school_id=$1 AND follower_id=$2 AND target_id=$3")
        .bind(school)
        .bind(alice.id)
        .bind(bob.id)
        .execute(&mut *revocation)
        .await
        .unwrap();
    let pending = app.dm_conversations.execute(
        bob,
        ConversationsCommand::Send(conversation, draft("撤权竞态不可写入")),
    );
    tokio::pin!(pending);
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(50), pending.as_mut())
            .await
            .is_err()
    );
    revocation.commit().await.unwrap();
    assert!(matches!(
        pending.await,
        Err(Error::DirectMessage("mutual_follow_required"))
    ));
    app.community
        .interaction
        .follow(alice, school, bob.id, false)
        .await
        .unwrap();
    assert!(
        app.dm_conversations
            .execute(
                bob,
                ConversationsCommand::Send(conversation, draft("已取关不可发"))
            )
            .await
            .is_err()
    );
    assert_eq!(
        app.dm_conversations
            .execute(
                alice,
                ConversationsCommand::Send(conversation, outgoing.clone())
            )
            .await
            .unwrap()["replayed"],
        true
    );
    app.community
        .interaction
        .follow(alice, school, bob.id, true)
        .await
        .unwrap();
    let (left, right) = tokio::join!(
        app.dm_conversations.execute(
            alice,
            ConversationsCommand::Send(conversation, draft("并发A"))
        ),
        app.dm_conversations.execute(
            bob,
            ConversationsCommand::Send(conversation, draft("并发B"))
        )
    );
    let left = left.unwrap();
    let right = right.unwrap();
    assert_ne!(left["seq"], right["seq"]);
    app.dm_conversations
        .execute(bob, ConversationsCommand::Read(conversation, 3))
        .await
        .unwrap();
    app.dm_conversations
        .execute(bob, ConversationsCommand::Read(conversation, 1))
        .await
        .unwrap();
    let read: i64 = sqlx::query_scalar(
        "SELECT last_read_seq FROM dm_participants WHERE conversation_id=$1 AND principal_id=$2",
    )
    .bind(conversation)
    .bind(bob.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(read, 3);
    assert!(
        app.dm_conversations
            .execute(
                &manager,
                ConversationsCommand::OfficialList(Query::default())
            )
            .await
            .is_err()
    );
    app.dm_conversations
        .execute(
            &manager,
            ConversationsCommand::SetAgent(
                manager.id,
                Agent {
                    can_contact: true,
                    can_review: true,
                },
            ),
        )
        .await
        .unwrap();
    assert!(matches!(
        app.dm_conversations
            .execute(
                &manager,
                ConversationsCommand::OfficialMessages(conversation, Query::default())
            )
            .await,
        Err(Error::NotFound)
    ));
    let evidence = app
        .dm_reports
        .execute(&manager, ReportsCommand::Evidence(id(&report)))
        .await
        .unwrap();
    assert!(evidence["evidence"].as_array().unwrap().len() <= 5);
    app.dm_reports
        .execute(
            &manager,
            ReportsCommand::Resolve(id(&report), "已核对".into()),
        )
        .await
        .unwrap();
    let official = app
        .dm_conversations
        .execute(
            &manager,
            ConversationsCommand::OfficialStart(OfficialStart {
                target_account_id: alice.id,
                contact_reason: "account".into(),
                internal_basis: "测试工单001".into(),
                text: "官方联系".into(),
                client_message_id: Uuid::new_v4(),
            }),
        )
        .await
        .unwrap();
    let official_id = id(&official);
    let reviewed = app
        .dm_moderator_access
        .execute(
            &manager,
            ModeratorAccessCommand::ModerationView(None, official_id, review()),
        )
        .await
        .unwrap();
    assert_eq!(reviewed["participants"][1]["kind"], "official");
    assert_eq!(
        reviewed["participants"][1]["principal_id"],
        reviewed["messages"][0]["sender_principal_id"]
    );
    assert!(reviewed["messages"][0].get("operator_account_id").is_none());
    let timeline = app
        .dm_conversations
        .execute(
            alice,
            ConversationsCommand::Messages(official_id, Query::default()),
        )
        .await
        .unwrap();
    assert_eq!(timeline["conversation"]["nickname"], "邻间管理号");
    assert!(timeline["conversation"].get("internal_basis").is_none());
    assert!(timeline["items"][0].get("operator_account_id").is_none());
    app.dm_conversations
        .execute(
            alice,
            ConversationsCommand::Send(official_id, draft("回复管理号")),
        )
        .await
        .unwrap();
    let official_report = app
        .dm_reports
        .execute(
            alice,
            ReportsCommand::Report(Report {
                message_id: id(&official["message"]),
                reason: "官方滥用测试".into(),
            }),
        )
        .await
        .unwrap();
    assert!(
        app.dm_reports
            .execute(&manager, ReportsCommand::Evidence(id(&official_report)))
            .await
            .is_err()
    );
    app.dm_conversations
        .execute(
            &manager,
            ConversationsCommand::SetAgent(
                manager.id,
                Agent {
                    can_contact: false,
                    can_review: true,
                },
            ),
        )
        .await
        .unwrap();
    assert!(
        app.dm_conversations
            .execute(
                &manager,
                ConversationsCommand::OfficialMessages(official_id, Query::default())
            )
            .await
            .is_err()
    );
    sqlx::query("UPDATE accounts SET bound_school_id=$2 WHERE id=$1")
        .bind(bob.id)
        .bind(other)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE accounts SET bound_school_id=$2 WHERE id=$1")
        .bind(bob.id)
        .bind(school)
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        app.dm_conversations
            .execute(
                alice,
                ConversationsCommand::Messages(conversation, Query::default())
            )
            .await,
        Err(Error::NotFound)
    ));
    assert!(
        app.dm_conversations
            .execute(alice, ConversationsCommand::Send(conversation, outgoing))
            .await
            .is_err()
    );
    let renewed = id(&app
        .dm_conversations
        .execute(alice, ConversationsCommand::Create(bob.id))
        .await
        .unwrap());
    assert_ne!(renewed, conversation);
    let router = linjian_api::http::app_router(app.clone());
    use tower::ServiceExt;
    sqlx::query(
        "INSERT INTO accounts(id, username, display_name, platform_admin, active, lifecycle_state)
         SELECT gen_random_uuid(), 'dm-roster-' || lpad(number::text, 2, '0'), '同名监管员',
                number <> 24, number <> 22, CASE WHEN number = 23 THEN 'closing' ELSE 'active' END
         FROM generate_series(1, 24) AS members(number)",
    )
    .execute(&pool)
    .await
    .unwrap();
    let roster_path = "/api/v1/platform/direct-message-moderators";
    let first_page = router
        .clone()
        .oneshot(
            axum::http::Request::builder()
                .uri(format!(
                    "{roster_path}?search=%20DM-ROSTER%20&filter%5Bstatus%5D=ungranted"
                ))
                .header("cookie", format!("linjian_session={admin_token}"))
                .header("origin", "http://localhost:5173")
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(first_page.status(), 200);
    let page: Value = serde_json::from_slice(
        &axum::body::to_bytes(first_page.into_body(), 65_536)
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(page["data"].as_array().unwrap().len(), 20);
    assert_eq!(page["data"][0]["type"], "direct-message-moderators");
    assert_eq!(
        page["data"][0]["attributes"],
        serde_json::json!({"username":"dm-roster-01","display_name":"同名监管员","can_view":false})
    );
    let roster_cursor = page["meta"]["next_cursor"].as_str().unwrap();
    for (status, expected) in [("ungranted", 200), ("granted", 422)] {
        let next_page = router
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .uri(format!("{roster_path}?search=dm-roster&filter%5Bstatus%5D={status}&page%5Bafter%5D={roster_cursor}"))
                    .header("cookie", format!("linjian_session={admin_token}"))
                    .header("origin", "http://localhost:5173")
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(next_page.status(), expected);
        if expected == 200 {
            let page: Value = serde_json::from_slice(
                &axum::body::to_bytes(next_page.into_body(), 65_536)
                    .await
                    .unwrap(),
            )
            .unwrap();
            assert_eq!(page["data"].as_array().unwrap().len(), 1);
            assert_eq!(page["data"][0]["attributes"]["username"], "dm-roster-21");
            assert!(page["meta"]["next_cursor"].is_null());
        }
    }
    for (token, origin) in [
        (&school_admin_token, "http://localhost:5173"),
        (&admin_token, "https://wrong.example"),
    ] {
        let forbidden = router
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .uri(roster_path)
                    .header("cookie", format!("linjian_session={token}"))
                    .header("origin", origin)
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(forbidden.status(), 403);
    }
    app.dm_conversations
        .execute(
            &manager,
            ConversationsCommand::SetAgent(
                manager.id,
                Agent {
                    can_contact: true,
                    can_review: true,
                },
            ),
        )
        .await
        .unwrap();
    for origin in [
        None,
        Some("https://wrong.example"),
        Some("http://localhost:5173"),
    ] {
        let mut request = axum::http::Request::builder()
            .uri("/api/v1/platform/official-direct-message-conversations")
            .header("cookie", format!("linjian_session={admin_token}"));
        if let Some(origin) = origin {
            request = request.header("origin", origin);
        }
        let response = router
            .clone()
            .oneshot(request.body(axum::body::Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            if origin == Some("http://localhost:5173") {
                200
            } else {
                403
            }
        );
    }
    let response=router.clone().oneshot(axum::http::Request::builder().method("PUT").uri(format!("/api/v1/platform/official-direct-message-agents/{}",manager.id)).header("cookie",format!("linjian_session={admin_token}")).header("origin","http://localhost:5173").header("content-type","application/vnd.api+json").body(axum::body::Body::from(serde_json::json!({"data":{"type":"official-direct-message-agents","attributes":{"can_contact":false,"can_review":false}}}).to_string())).unwrap()).await.unwrap();
    assert_eq!(response.status(), 403);
    let browser_response = router
        .clone()
        .oneshot(
            axum::http::Request::builder()
                .uri("/api/v1/platform/official-direct-message-conversations")
                .header("cookie", format!("linjian_session={admin_token}"))
                .header("sec-fetch-site", "same-origin")
                .header(
                    "referer",
                    "http://localhost:5173/admin?view=official-direct-messages",
                )
                .header("x-csrf-token", &manager.csrf)
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(browser_response.status(), 200);
    let response = router
        .clone()
        .oneshot(
            axum::http::Request::builder()
                .uri("/api/v1/miniapp/direct-message-conversations")
                .header("authorization", format!("Bearer {token}"))
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    assert_eq!(response.headers()["cache-control"], "private, no-store");
    let bytes = axum::body::to_bytes(response.into_body(), 65536)
        .await
        .unwrap();
    let wire: Value = serde_json::from_slice(&bytes).unwrap();
    assert!(wire["data"].is_array());
    assert!(
        !String::from_utf8(bytes.to_vec())
            .unwrap()
            .contains("internal_basis")
    );
    for attributes in [
        serde_json::json!({"text":"x","client_message_id":Uuid::new_v4(),"sender_principal_id":bob.id}),
        serde_json::json!({"text":"x","client_message_id":Uuid::new_v4(),"images":[]}),
    ] {
        let response=router.clone().oneshot(axum::http::Request::builder().method("POST").uri(format!("/api/v1/miniapp/direct-message-conversations/{renewed}/messages")).header("authorization",format!("Bearer {token}")).header("content-type","application/vnd.api+json").body(axum::body::Body::from(serde_json::json!({"data":{"type":"direct-messages","attributes":attributes}}).to_string())).unwrap()).await.unwrap();
        assert_eq!(response.status(), 422);
    }
    sqlx::query("UPDATE dm_messages SET created_at=now()-interval '181 days' WHERE id=$1")
        .bind(id(&sent))
        .execute(&pool)
        .await
        .unwrap();
    app.dm_retention.cleanup().await.unwrap();
    let deleted: bool = sqlx::query_scalar("SELECT text IS NULL FROM dm_messages WHERE id=$1")
        .bind(id(&sent))
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(deleted);
    let expiring = draft("待清理消息");
    let expired = app
        .dm_conversations
        .execute(alice, ConversationsCommand::Send(renewed, expiring.clone()))
        .await
        .unwrap();
    sqlx::query("UPDATE dm_messages SET created_at=now()-interval '181 days' WHERE id=$1")
        .bind(id(&expired))
        .execute(&pool)
        .await
        .unwrap();
    app.dm_retention.cleanup().await.unwrap();
    assert!(matches!(
        app.dm_conversations
            .execute(alice, ConversationsCommand::Send(renewed, expiring))
            .await,
        Err(Error::DirectMessage("message_expired"))
    ));
    pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&admin)
        .await
        .unwrap();
}
