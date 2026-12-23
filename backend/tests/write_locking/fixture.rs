use crate::{PgPool, Uuid, bootstrap, database, isolated, json, phone_bindings_tests};
use linjian_api::business::{Actor, SessionKind};
use linjian_api::identity::south::adapter::postgres::Repository as IdentityRepository;
use serde_json::Value;
use sqlx::{Postgres, Transaction};
use std::time::Duration;

pub(super) struct Fixture {
    pub admin: PgPool,
    pub pool: PgPool,
    pub schema: String,
    pub app: bootstrap::Application,
    pub school: Uuid,
    pub first: Actor,
    pub second: Actor,
}

impl Fixture {
    pub async fn new() -> Self {
        Self::with_migrator(&database::MIGRATOR).await
    }

    pub async fn with_migrator(migrator: &sqlx::migrate::Migrator) -> Self {
        let url = std::env::var("LINJIAN_TEST_DATABASE_URL").expect("isolated test URL required");
        let admin = PgPool::connect(&url).await.unwrap();
        let schema = format!("write_locking_{}", Uuid::new_v4().simple());
        let pool = isolated(&admin, &schema).await;
        migrator.run(&pool).await.unwrap();
        let school = Uuid::new_v4();
        sqlx::query("INSERT INTO schools(id,name,latitude,longitude,province,city,area) VALUES($1,'锁序测试校',23.1,113.3,'广东省','广州市','天河区')")
            .bind(school).execute(&pool).await.unwrap();
        let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
        let mut actors = Vec::new();
        for login in ["first", "second"] {
            let account = Uuid::new_v4();
            sqlx::query("INSERT INTO accounts(id,username,display_name,bound_school_id) VALUES($1,$2,$2,$3)")
                .bind(account).bind(login).bind(school).execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO miniapp_users(account_id,nickname) VALUES($1,$2)")
                .bind(account)
                .bind(login)
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO miniapp_identities(app_id,openid,account_id) VALUES('locking-test',$1,$2)")
                .bind(account.to_string()).bind(account).execute(&pool).await.unwrap();
            sqlx::query(
                "INSERT INTO school_memberships(school_id,account_id,role) VALUES($1,$2,'member')",
            )
            .bind(school)
            .bind(account)
            .execute(&pool)
            .await
            .unwrap();
            phone_bindings_tests::verify_fixture_phone(&pool, account).await;
            actors.push(
                IdentityRepository(app.pool.clone())
                    .session(account, SessionKind::Miniapp, None)
                    .await
                    .unwrap()
                    .1,
            );
        }
        let second = actors.pop().unwrap();
        let first = actors.pop().unwrap();
        Self {
            admin,
            pool,
            schema,
            app,
            school,
            first,
            second,
        }
    }

    pub async fn administrator(&self) -> Actor {
        let account = Uuid::new_v4();
        sqlx::query("INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,'school-lock-admin','学校锁管理员',true)")
            .bind(account).execute(&self.pool).await.unwrap();
        IdentityRepository(self.app.pool.clone())
            .session(
                account,
                SessionKind::AdminBrowser,
                Some("http://localhost:5173"),
            )
            .await
            .unwrap()
            .1
    }

    pub async fn close(self) {
        self.pool.close().await;
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DROP SCHEMA {} CASCADE",
            self.schema
        )))
        .execute(&self.admin)
        .await
        .unwrap();
        self.admin.close().await;
    }
}

pub(super) async fn activity(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    school: Uuid,
) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO statistics_activity_events(event_id,account_id,school_id,kind,occurred_at) VALUES($1,$2,$3,'feed_open',now())")
        .bind(Uuid::new_v4()).bind(actor.id).bind(school).execute(&mut **tx).await?;
    Ok(())
}

pub(super) async fn backend_pid(tx: &mut Transaction<'_, Postgres>) -> i32 {
    sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&mut **tx)
        .await
        .unwrap()
}

pub(super) async fn wait_blocked(pool: &PgPool, waiting: i32, blocking: i32) -> Value {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let blocked: bool = sqlx::query_scalar("SELECT $2=ANY(pg_blocking_pids($1))")
                .bind(waiting).bind(blocking).fetch_one(pool).await.unwrap();
            if blocked {
                return sqlx::query_scalar("SELECT jsonb_build_object('waiting_pid',$1,'blocking_pids',pg_blocking_pids($1),'locks',(SELECT coalesce(jsonb_agg(jsonb_build_object('pid',pid,'locktype',locktype,'relation',relation::regclass::text,'transactionid',transactionid::text,'mode',mode,'granted',granted)),'[]') FROM pg_locks WHERE pid IN ($1,$2)))")
                    .bind(waiting).bind(blocking).fetch_one(pool).await.unwrap();
            }
            tokio::task::yield_now().await;
        }
    }).await.expect("expected blocking edge was not observed")
}

pub(super) async fn wait_any_blocked(pool: &PgPool, blocking: i32) -> i32 {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let waiting: Option<i32> = sqlx::query_scalar(
                "SELECT pid FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)) LIMIT 1",
            )
            .bind(blocking)
            .fetch_optional(pool)
            .await
            .unwrap();
            if let Some(waiting) = waiting {
                return waiting;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("expected blocked operation was not observed")
}

pub(super) fn post_input(content: &str) -> linjian_api::community::domain::PostInput {
    serde_json::from_value(json!({"title":"","content":content,"image_asset_ids":[],"tags":[]}))
        .unwrap()
}
