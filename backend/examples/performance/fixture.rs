use super::Failure;
use linjian_api::{database, identity::south::adapter::postgres::Repository};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{
    fs::OpenOptions,
    io::Write,
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::Path,
    time::Duration,
};
use uuid::Uuid;

pub async fn pool(url: &str) -> Result<PgPool, Failure> {
    pool_with_options(url, 10, 1000).await
}

pub async fn pool_with_options(
    url: &str,
    maximum: u32,
    timeout_ms: u64,
) -> Result<PgPool, Failure> {
    if !(1..=30).contains(&maximum) || !(100..=3000).contains(&timeout_ms) {
        return Err("diagnostic pool must be 1..=30 and acquire timeout 100..=3000ms".into());
    }
    Ok(linjian_api::observability::database::pool_options(maximum, Duration::from_millis(timeout_ms))
        .after_connect(|connection, _| Box::pin(async move {
            metrics::counter!("linjian_database_connections_opened_total").increment(1);
            sqlx::query("SELECT set_config('statement_timeout','15s',false),set_config('lock_timeout','2s',false),set_config('idle_in_transaction_session_timeout','30s',false)")
                .execute(connection).await?;
            Ok(())
        })).connect(url).await?)
}

pub async fn connect() -> Result<PgPool, Failure> {
    let raw = std::env::var("LINJIAN_TEST_DATABASE_URL")
        .map_err(|_| "explicit LINJIAN_TEST_DATABASE_URL is required; no fallback")?;
    let url = url::Url::parse(&raw)?;
    let name = url.path().trim_start_matches('/');
    if !name.starts_with("linjian_perf_")
        || std::env::var("LINJIAN_PERF_CONFIRM_TARGET").as_deref() != Ok(name)
    {
        return Err("only an explicitly confirmed linjian_perf_* database is accepted".into());
    }
    let pool = pool(&raw).await?;
    let actual: String = sqlx::query_scalar("SELECT current_database()")
        .fetch_one(&pool)
        .await?;
    if actual != name {
        return Err("database identity mismatch".into());
    }
    Ok(pool)
}

pub fn private_json(path: &Path, value: &Value) -> Result<(), Failure> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    serde_json::to_writer(&mut file, value)?;
    file.write_all(b"\n")?;
    Ok(())
}

pub async fn require_marker(pool: &PgPool, marker: Uuid) -> Result<(), Failure> {
    let matches: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM linjian_perf_fixture WHERE id=$1)")
            .bind(marker)
            .fetch_one(pool)
            .await?;
    if !matches {
        return Err("fixture marker mismatch".into());
    }
    Ok(())
}

pub async fn prepare(
    pool: &PgPool,
    output: &Path,
    base_url: &str,
    users: u32,
    posts: u32,
    comments: u32,
    school_distribution: &str,
) -> Result<(), Failure> {
    if !matches!(school_distribution, "hotspot" | "balanced" | "single") {
        return Err("unknown school distribution".into());
    }
    if users < 10 || posts < 200 || comments < posts {
        return Err("fixture requires >=10 users, >=200 posts and comments>=posts".into());
    }
    let target = url::Url::parse(base_url)?;
    if target.path() != "/"
        || target.query().is_some()
        || target.fragment().is_some()
        || !target.username().is_empty()
        || target.password().is_some()
        || !matches!(target.scheme(), "http" | "https")
    {
        return Err("base URL must be a plain HTTP(S) origin".into());
    }
    let tables: i64 = sqlx::query_scalar("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')")
        .fetch_one(pool).await?;
    if tables != 0 {
        return Err("fixture preparation requires an EMPTY independent database".into());
    }
    std::fs::create_dir(output)?;
    std::fs::set_permissions(output, std::fs::Permissions::from_mode(0o700))?;
    database::migrate(pool).await?;
    let marker = Uuid::new_v4();
    sqlx::raw_sql("CREATE TABLE linjian_perf_fixture(id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now()); CREATE TABLE linjian_perf_accounts(sequence integer PRIMARY KEY,account_id uuid UNIQUE NOT NULL,school_id uuid NOT NULL)")
        .execute(pool).await?;
    sqlx::query("INSERT INTO linjian_perf_fixture(id) VALUES($1)")
        .bind(marker)
        .execute(pool)
        .await?;
    sqlx::query("INSERT INTO schools(id,name,latitude,longitude,province,city,area) SELECT md5('linjian-perf-school-'||seq)::uuid,'性能测试学校'||seq,23.1,113.3,'广东省','广州市','天河区' FROM generate_series(0,9) seq")
        .execute(pool).await?;
    sqlx::query("INSERT INTO linjian_perf_accounts SELECT seq,md5('linjian-perf-user-'||seq)::uuid,md5('linjian-perf-school-'||CASE WHEN $2='single' THEN 0 WHEN $2='balanced' THEN seq%10 WHEN seq%100<70 THEN 0 ELSE 1+seq%9 END)::uuid FROM generate_series(1,$1) seq")
        .bind(users as i32).bind(school_distribution).execute(pool).await?;
    sqlx::raw_sql("INSERT INTO accounts(id,username,display_name,bound_school_id) SELECT account_id,'linjian-perf-'||sequence,'性能用户'||sequence,school_id FROM linjian_perf_accounts; INSERT INTO miniapp_users(account_id,nickname) SELECT account_id,'性能用户'||sequence FROM linjian_perf_accounts; INSERT INTO miniapp_identities(app_id,openid,account_id) SELECT 'linjian-perf-app',account_id::text,account_id FROM linjian_perf_accounts; INSERT INTO school_memberships(school_id,account_id,role) SELECT school_id,account_id,'member' FROM linjian_perf_accounts")
        .execute(pool).await?;
    sqlx::query("INSERT INTO accounts(id,username,display_name,platform_admin) VALUES(md5('linjian-perf-moderator')::uuid,'linjian-perf-moderator','测试数据审核员',true)")
        .execute(pool).await?;
    let cipher = linjian_api::miniapp_users::south::adapter::phone_cipher::PhoneCipher::new(
        &format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()),
        "linjian-perf-only".into(),
    )
    .map_err(std::io::Error::other)?;
    let identities: Vec<(Uuid, Uuid)> =
        sqlx::query_as("SELECT account_id,school_id FROM linjian_perf_accounts ORDER BY sequence")
            .fetch_all(pool)
            .await?;
    let mut credentials = Vec::with_capacity(users as usize);
    for (account, school) in identities {
        sqlx::query("INSERT INTO miniapp_phone_bindings(account_id,status,phone_ciphertext,key_version,country_code,phone_last4,app_id,verified_at,notice_version,revision) VALUES($1,'verified',$2,'linjian-perf-only','86','8000','linjian-perf-app',now(),'linjian-phone-v1',1)")
            .bind(account).bind(cipher.encrypt(account, "13800138000")?).execute(pool).await?;
        let mut transaction = pool.begin().await?;
        let session =
            Repository::miniapp_credentials_in(&mut transaction, account, "linjian-perf-app")
                .await?;
        transaction.commit().await?;
        credentials.push(json!({"account_id": account, "school_id": school,
            "token": session["access_token"], "refresh_token": session["refresh_token"],
            "access_expires_at": session["access_expires_at"]}));
    }
    eprintln!("performance fixture: {users} distinct miniapp sessions prepared");
    for start in (1..=posts).step_by(5000) {
        sqlx::query("INSERT INTO posts(id,school_id,author_id,title,content,audit_status,visibility,created_via,audience,created_at,display_published_at) SELECT md5('linjian-perf-post-'||seq)::uuid,u.school_id,u.account_id,'校园纯文字讨论'||seq,'基线正文 '||seq||E'\n'||repeat('校园 abc，讨论。',CASE WHEN seq%100<70 THEN 50 WHEN seq%100<95 THEN 200 ELSE 800 END),'pending',CASE WHEN seq%20=1 THEN 'hidden' WHEN seq%20=2 THEN 'deleted' ELSE 'visible' END,'miniapp',CASE WHEN seq%20=3 THEN 'author_only' ELSE 'public' END,now()-seq*interval '1 second',now()-seq*interval '1 second' FROM generate_series($1,$2) seq JOIN linjian_perf_accounts u ON u.sequence=1+(seq-1)%$3")
            .bind(start as i32).bind(posts.min(start+4999) as i32).bind(users as i32).execute(pool).await?;
        super::publication::approve_batch(pool, start, posts.min(start + 4999)).await?;
    }
    for start in (1..=comments).step_by(5000) {
        sqlx::query("INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status,root_id,deleted) SELECT md5('linjian-perf-comment-'||seq)::uuid,p.school_id,p.id,p.author_id,'基线评论 '||seq||repeat('校园 abc，讨论。',CASE WHEN seq%100<70 THEN 25 WHEN seq%100<95 THEN 50 ELSE 100 END),'approved',md5('linjian-perf-comment-'||seq)::uuid,p.visibility='deleted' FROM generate_series($1,$2) seq JOIN posts p ON p.id=md5('linjian-perf-post-'||(1+(seq-1)%$3))::uuid")
            .bind(start as i32).bind(comments.min(start+4999) as i32).bind(posts as i32).execute(pool).await?;
    }
    sqlx::raw_sql("ANALYZE").execute(pool).await?;
    let schools: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM schools ORDER BY name")
        .fetch_all(pool)
        .await?;
    let mut samples = serde_json::Map::new();
    for school in schools {
        let ids: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM posts WHERE school_id=$1 AND linjian_post_public(posts) ORDER BY display_published_at DESC,id LIMIT 100")
            .bind(school).fetch_all(pool).await?;
        if ids.is_empty() {
            continue;
        }
        let count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM posts WHERE school_id=$1 AND linjian_post_public(posts)",
        )
        .bind(school)
        .fetch_one(pool)
        .await?;
        samples.insert(
            school.to_string(),
            json!({"post_ids": ids, "max_page": (count / 20).clamp(1, 1000)}),
        );
    }
    let database: String = sqlx::query_scalar("SELECT current_database()")
        .fetch_one(pool)
        .await?;
    let school_user_counts: Value = sqlx::query_scalar("SELECT jsonb_object_agg(school_id,users) FROM (SELECT school_id,count(*) AS users FROM linjian_perf_accounts GROUP BY school_id) distribution")
        .fetch_one(pool).await?;
    private_json(
        &output.join("credentials.json"),
        &json!({"fixture_id": marker, "users": credentials}),
    )?;
    private_json(
        &output.join("target.json"),
        &json!({
            "fixture_id": marker, "database_name": database, "approved_base_url": base_url.trim_end_matches('/'),
            "samples": samples, "users": users, "posts": posts, "comments": comments,
            "school_distribution": school_distribution,
            "school_user_counts": school_user_counts,
            "created_at": chrono::Utc::now(), "session_window_seconds": 7200,
            "limitations": ["baseline comments are roots only", "no source binding; manual moderation", "no follow/reaction history"],
        }),
    )?;
    eprintln!("performance fixture: {posts} posts / {comments} comments prepared");
    Ok(())
}
