//! Offline snapshot tooling: source is repeatable-read/read-only; target must be
//! an empty Linjian database. Sessions, machine credentials never move; source event identities and deduplication evidence are preserved.
use crate::business::{Error, Result, require};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{Connection, PgPool, Row};
use std::collections::BTreeMap;

pub const SCHEMA_VERSION: u32 = 19;

pub const TABLES: &[&str] = &[
    "schools",
    "accounts",
    "school_memberships",
    "school_member_authorizations",
    "school_member_permission_overrides",
    "school_message_advertisements",
    "school_message_advertisement_revisions",
    "school_message_advertisement_decisions",
    "file_assets",
    "miniapp_avatar_assets",
    "miniapp_users",
    "miniapp_identities",
    "miniapp_registration_blocks",
    "miniapp_registration_block_keys",
    "account_cancellation_requests",
    "account_cancellation_jobs",
    "post_seed_batches",
    "posts",
    "post_images",
    "post_seed_items",
    "comments",
    "post_reactions",
    "comment_reactions",
    "follows",
    "community_profile_preferences",
    "notifications",
    "comment_notification_deliveries",
    "moderation_events",
    "forum_publication_snapshots",
    "publication_snapshot_images",
    "source_connections",
    "source_connection_versions",
    "school_source_bindings",
    "school_source_binding_versions",
    "forum_source_versions",
    "miniapp_link_assets",
    "forum_outbox",
    "forum_publication_preparations",
    "forum_message_advertisement_snapshots",
    "forum_post_recommendations",
    "forum_source_terminations",
    "cases",
    "operation_service_tags",
    "operation_resources",
    "operation_entry_versions",
    "media_assets",
    "operational_media",
    "operation_resource_publications",
    "operation_home_popup_drafts",
    "operation_home_popup_events",
    "customer_config",
    "operation_config_revisions",
    "operation_metric_events",
    "operation_action_events",
    "operation_daily_metrics",
    "operation_report_snapshots",
    "audit_events",
    "file_asset_references",
];
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    pub schema_version: u32,
    pub tables: BTreeMap<String, Vec<Value>>,
    pub digest: String,
    pub files: BTreeMap<uuid::Uuid, Vec<u8>>,
}
fn normalize(rows: &mut [Value]) {
    for row in rows.iter_mut() {
        if row.get("store_id").is_some() {
            row["store_id"] = json!(uuid::Uuid::nil());
        }
    }
    rows.sort_by_cached_key(Value::to_string);
}
fn digest(tables: &BTreeMap<String, Vec<Value>>) -> String {
    crate::business::hash(&serde_json::to_string(tables).expect("serializable JSON"))
}
fn filter(table: &str) -> &'static str {
    match table {
        "file_asset_references" => " WHERE object_type <> 'product_previews'",
        "audit_events" => {
            " WHERE action LIKE 'post.%' OR action LIKE 'comment.%' OR action LIKE 'case.%' OR action LIKE 'school.%' OR action LIKE 'account.%' OR action LIKE 'registration_block.%' OR action='miniapp_user.status' OR action LIKE 'resource.%' OR action LIKE 'operation.%'"
        }
        _ => "",
    }
}
pub async fn export(
    pool: &PgPool,
    files: &crate::media::south::adapter::filesystem::Files,
) -> Result<Snapshot> {
    let mut lock = crate::media::south::adapter::lifecycle::FileLock::shared(pool).await?;
    let mut tx = lock.connection.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;
    let mut payloads = BTreeMap::new();
    let rows =
        sqlx::query("SELECT id,store_id,size_bytes,sha256 FROM file_assets WHERE state='ready'")
            .fetch_all(&mut *tx)
            .await?;
    for row in rows {
        let id: uuid::Uuid = row.get("id");
        payloads.insert(
            id,
            files
                .read(
                    row.get("store_id"),
                    id,
                    row.get("size_bytes"),
                    row.get("sha256"),
                )
                .await?,
        );
    }
    let mut tables = BTreeMap::new();
    for table in TABLES {
        let query = format!("SELECT to_jsonb(t) FROM {table} t{}", filter(table));
        let mut rows: Vec<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(query))
            .fetch_all(&mut *tx)
            .await?;
        normalize(&mut rows);
        tables.insert((*table).into(), rows);
    }
    tx.commit().await?;
    lock.release().await?;
    Ok(Snapshot {
        schema_version: SCHEMA_VERSION,
        digest: digest(&tables),
        tables,
        files: payloads,
    })
}
pub fn validate_header(snapshot: &Snapshot) -> Result<()> {
    require(
        snapshot.schema_version == SCHEMA_VERSION,
        "快照版本不受支持，仅支持格式 19",
    )?;
    require(
        snapshot.digest == digest(&snapshot.tables),
        "快照摘要不匹配",
    )?;
    require(
        snapshot.tables.len() == TABLES.len()
            && TABLES
                .iter()
                .all(|table| snapshot.tables.contains_key(*table)),
        "快照表清单不匹配",
    )
}

fn validate_wechat_app(identities: &[Value], confirmed_app: Option<&str>) -> Result<()> {
    require(
        identities.is_empty()
            || confirmed_app.is_some_and(|app| {
                !app.is_empty()
                    && identities
                        .iter()
                        .all(|row| row["app_id"].as_str() == Some(app))
            }),
        "含微信身份的快照必须确认同一小程序 AppID，并与目标 LINJIAN_WX_APP_ID 一致",
    )
}

pub async fn import(
    pool: &PgPool,
    snapshot: &Snapshot,
    confirmed_app: Option<&str>,
    files: &crate::media::south::adapter::filesystem::Files,
) -> Result<Value> {
    validate_header(snapshot)?;
    validate_wechat_app(&snapshot.tables["miniapp_identities"], confirmed_app)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(78234610245)")
        .execute(&mut *tx)
        .await?;
    let target: Option<String> = sqlx::query_scalar(
        "SELECT application FROM application_metadata WHERE singleton AND schema_generation=2",
    )
    .fetch_optional(&mut *tx)
    .await?;
    require(
        target.as_deref() == Some("linjian"),
        "目标必须是 Linjian 独立数据库",
    )?;
    let mut writable_columns = BTreeMap::new();
    for table in TABLES {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "LOCK TABLE {table} IN EXCLUSIVE MODE"
        )))
        .execute(&mut *tx)
        .await?;
        let exists: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT EXISTS(SELECT 1 FROM {table})"
        )))
        .fetch_one(&mut *tx)
        .await?;
        require(!exists, "目标已有业务数据，拒绝覆盖；请使用新的隔离库")?;
        let columns: Vec<(String, bool)> = sqlx::query_as(
            "SELECT column_name::text, is_generated='NEVER' FROM information_schema.columns
             WHERE table_schema=current_schema() AND table_name=$1 ORDER BY ordinal_position",
        )
        .bind(table)
        .fetch_all(&mut *tx)
        .await?;
        for row in &snapshot.tables[*table] {
            require(
                row.as_object().is_some_and(|fields| {
                    fields.len() == columns.len()
                        && columns.iter().all(|(name, _)| fields.contains_key(name))
                }),
                "快照列清单不匹配",
            )?;
        }
        writable_columns.insert(
            *table,
            columns
                .into_iter()
                .filter_map(|(name, writable)| writable.then_some(name))
                .collect::<Vec<_>>(),
        );
    }
    sqlx::query("SET CONSTRAINTS ALL DEFERRED")
        .execute(&mut *tx)
        .await?;
    let expected_files: Vec<&Value> = snapshot.tables["file_assets"]
        .iter()
        .filter(|v| v["state"] == "ready")
        .collect();
    require(
        expected_files.len() == snapshot.files.len(),
        "文件包清单不完整",
    )?;
    for asset in &expected_files {
        let id = crate::business::uuid(asset, "id")?;
        let bytes = snapshot
            .files
            .get(&id)
            .ok_or(Error::Invalid("文件缺失".into()))?;
        require(
            Some(bytes.len() as u64) == asset["size_bytes"].as_u64()
                && Some(crate::media::south::adapter::filesystem::digest(bytes).as_str())
                    == asset["sha256"].as_str(),
            "文件摘要或大小不匹配",
        )?;
    }
    for table in [
        "schools",
        "miniapp_users",
        "posts",
        "cases",
        "operation_resources",
        "operation_entry_versions",
        "operation_resource_publications",
        "operation_home_popup_drafts",
        "forum_publication_snapshots",
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "ALTER TABLE {table} DISABLE TRIGGER file_references"
        )))
        .execute(&mut *tx)
        .await?;
    }
    // Restore immutable review evidence without applying today's live authorization policy.
    // This offline operation already requires an empty target and an exact snapshot digest.
    for (table, trigger) in [
        ("school_source_bindings", "forum_binding_history"),
        ("posts", "seed_post_guard"),
        ("posts", "forum_post_outbox"),
        ("posts", "forum_post_publication_guard"),
        ("moderation_events", "forum_decision_guard"),
        ("forum_publication_snapshots", "forum_new_snapshot_guard"),
        ("forum_publication_snapshots", "aaa_snapshot_images"),
        ("publication_snapshot_images", "snapshot_images_immutable"),
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "ALTER TABLE {table} DISABLE TRIGGER {trigger}"
        )))
        .execute(&mut *tx)
        .await?;
    }
    for table in TABLES {
        let rows = &snapshot.tables[*table];
        let columns = &writable_columns[*table];
        let quoted = columns
            .iter()
            .map(|c| format!("\"{}\"", c.replace('"', "\"\"")))
            .collect::<Vec<_>>()
            .join(",");
        for row in rows {
            let mut row = row.clone();
            if *table == "file_assets" {
                row["store_id"] = json!(files.store_id);
            }
            sqlx::query(sqlx::AssertSqlSafe(format!("INSERT INTO {table}({quoted}) SELECT {quoted} FROM jsonb_populate_record(NULL::{table},$1)"))).bind(&row).execute(&mut *tx).await?;
        }
    }
    // Validate the restored cyclic references before altering trigger configuration.
    sqlx::query("SET CONSTRAINTS ALL IMMEDIATE")
        .execute(&mut *tx)
        .await?;
    for (table, trigger) in [
        ("school_source_bindings", "forum_binding_history"),
        ("posts", "seed_post_guard"),
        ("posts", "forum_post_outbox"),
        ("posts", "forum_post_publication_guard"),
        ("moderation_events", "forum_decision_guard"),
        ("forum_publication_snapshots", "forum_new_snapshot_guard"),
        ("forum_publication_snapshots", "aaa_snapshot_images"),
        ("publication_snapshot_images", "snapshot_images_immutable"),
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "ALTER TABLE {table} ENABLE TRIGGER {trigger}"
        )))
        .execute(&mut *tx)
        .await?;
    }
    for table in [
        "schools",
        "miniapp_users",
        "posts",
        "cases",
        "operation_resources",
        "operation_entry_versions",
        "operation_resource_publications",
        "operation_home_popup_drafts",
        "forum_publication_snapshots",
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "ALTER TABLE {table} ENABLE TRIGGER file_references"
        )))
        .execute(&mut *tx)
        .await?;
    }
    let invalid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM file_asset_references r JOIN file_assets f ON f.id=r.asset_id LEFT JOIN posts p ON r.object_type='posts' AND p.id=r.object_id LEFT JOIN cases c ON r.object_type='cases' AND c.id=r.object_id WHERE f.state<>'ready' OR NOT f.ever_bound OR f.gc_after IS NOT NULL OR (r.object_type='posts' AND (p.id IS NULL OR p.visibility='deleted')) OR (r.object_type='cases' AND (c.id IS NULL OR (c.kind='feedback' AND c.deleted_at IS NOT NULL))))")
        .fetch_one(&mut *tx).await?;
    require(!invalid, "快照图片引用或清理状态不一致")?;
    // Exact restoration never creates replacement events or drops request idempotency.
    // Active source configuration and credentials are not imported; an administrator configures the destination explicitly.
    let mut actual = BTreeMap::new();
    for table in TABLES {
        let mut rows: Vec<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT to_jsonb(t) FROM {table} t{} ",
            filter(table)
        )))
        .fetch_all(&mut *tx)
        .await?;
        normalize(&mut rows);
        actual.insert((*table).to_owned(), rows);
    }
    // New/removed/generated columns must not silently hide a data loss.
    for table in TABLES {
        let mut expected = snapshot.tables[*table].clone();
        normalize(&mut expected);
        require(actual[*table] == expected, "导入后数据核对失败，事务已回滚")?;
    }
    let counts: BTreeMap<_, _> = actual.iter().map(|(t, r)| (t.clone(), r.len())).collect();
    let report = json!({"source_digest":snapshot.digest,"target_digest":digest(&actual),"counts":counts,"sessions_imported":false,"history_enqueued":false});
    let batch_id = uuid::Uuid::now_v7();
    sqlx::query("INSERT INTO migration_runs(id,source_hash,summary) VALUES($1,$2,$3)")
        .bind(batch_id)
        .bind(&snapshot.digest)
        .bind(&report)
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO source_import_batches(id) VALUES($1)")
        .bind(batch_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO source_imported_posts(post_id,batch_id) SELECT id,$1 FROM posts")
        .bind(batch_id)
        .execute(&mut *tx)
        .await?;
    for asset in expected_files {
        let id = crate::business::uuid(asset, "id")?;
        files.write(id, snapshot.files[&id].clone()).await?;
    }
    tx.commit().await?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_wechat_identities_only_for_the_confirmed_app() {
        let identities = [json!({"app_id":"current-app"})];
        assert!(validate_wechat_app(&[], None).is_ok());
        assert!(validate_wechat_app(&identities, Some("current-app")).is_ok());
        assert!(validate_wechat_app(&identities, None).is_err());
        assert!(validate_wechat_app(&identities, Some("")).is_err());
        assert!(validate_wechat_app(&identities, Some("different-app")).is_err());
        assert!(
            validate_wechat_app(&[json!({"openid":"missing-app"})], Some("current-app")).is_err()
        );
    }
}
