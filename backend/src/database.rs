use sqlx::{
    Connection, PgPool,
    migrate::{Migrate, MigrateError, Migrator},
};

pub static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

pub async fn migrate(pool: &PgPool) -> Result<(), MigrateError> {
    const SERVICE_CUTOVER: i64 = 23;
    let migrator = Migrator {
        migrations: MIGRATOR.migrations.clone(),
        locking: false,
        ..Migrator::DEFAULT
    };
    let mut connection = pool.acquire().await?;
    connection.close_on_drop();
    connection.lock().await?;
    migrator
        .run_direct(Some(SERVICE_CUTOVER - 1), &mut *connection, false)
        .await?;
    let applied = connection
        .list_applied_migrations(&migrator.table_name)
        .await?;
    if !applied
        .iter()
        .any(|record| record.version == SERVICE_CUTOVER)
    {
        let mut transaction = connection.begin().await?;
        sqlx::raw_sql(
            "LOCK TABLE operation_resources, operation_service_targets, operation_target_versions,
             operation_target_reviews, operation_partners, operation_cooperations,
             operation_report_snapshots, operation_daily_metrics, operation_metric_events,
             operation_action_events IN ACCESS EXCLUSIVE MODE",
        )
        .execute(&mut *transaction)
        .await?;
        let needs_bridge: bool =
            sqlx::query_scalar(include_str!("database/service_cutover_needed.sql"))
                .fetch_one(&mut *transaction)
                .await?;
        if needs_bridge {
            sqlx::raw_sql(include_str!("database/service_cutover_stage.sql"))
                .execute(&mut *transaction)
                .await
                .map_err(|error| MigrateError::ExecuteMigration(error, SERVICE_CUTOVER))?;
        }
        migrator
            .run_direct(Some(SERVICE_CUTOVER), &mut *transaction, false)
            .await?;
        if needs_bridge {
            sqlx::raw_sql(include_str!("database/service_cutover_restore.sql"))
                .execute(&mut *transaction)
                .await
                .map_err(|error| MigrateError::ExecuteMigration(error, SERVICE_CUTOVER))?;
        }
        transaction.commit().await?;
    }
    migrator.run_direct(None, &mut *connection, false).await?;
    connection.unlock().await
}

impl From<sqlx::Error> for crate::business::Error {
    fn from(e: sqlx::Error) -> Self {
        if matches!(e, sqlx::Error::PoolTimedOut)
            || e.as_database_error()
                .is_some_and(|error| matches!(error.code().as_deref(), Some("55P03" | "57014")))
        {
            tracing::warn!(
                database_code = ?e.as_database_error().and_then(|error| error.code()),
                pool_timeout = matches!(e, sqlx::Error::PoolTimedOut),
                "forum database operation reached its wait limit"
            );
            return Self::Unavailable;
        }
        if e.as_database_error()
            .is_some_and(|x| x.constraint() == Some("file_asset_binding"))
        {
            return Self::Invalid("图片已失效或不可用于当前操作".into());
        }
        if e.as_database_error()
            .is_some_and(|x| x.is_unique_violation())
        {
            Self::Conflict
        } else {
            tracing::error!(
                database_code = ?e.as_database_error().and_then(|error| error.code()),
                pool_timeout = matches!(e, sqlx::Error::PoolTimedOut),
                pool_closed = matches!(e, sqlx::Error::PoolClosed),
                io = matches!(e, sqlx::Error::Io(_)),
                tls = matches!(e, sqlx::Error::Tls(_)),
                "forum database operation failed"
            );
            Self::Database(e.to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn migration_checksums_match_sqlx_08_records() {
        let expected = [
            (
                1,
                "80e5dad6b5f18863c466df0a81b81bef572cfb5119ddc523a094c8bcd8b8a277ba5807b9272acc49822e99beb405ba1e",
            ),
            (
                2,
                "d903c1a93195e26436097371cb9e1ad9b3e19659f63bfd34d0f9db6300619de81f0b88def95bafc1b6557f98a7d00815",
            ),
            (
                3,
                "64c8cdd10917c5eaabf3de4b581fe8c1b1e1b2e926014c3bc9dd9e4ac6e0850ae21cd862638aa70ddada16ddcfc29af0",
            ),
            (
                4,
                "3c760e3204c327eb4087b7b8e5fb74f946906a6ba31e6ad54209e4aaa260cfaa07d2cd3aa3be9768891b00bf8a1bbf27",
            ),
            (
                5,
                "c4402c108a3267ac298ded4085e66035b707bfdbf823dec6a7e658e923d4e79b588eaaee8aabfc6d6b768b6db924ce9c",
            ),
            (
                6,
                "0b5669cf9538a67d93fe5630bf240604adea5bd9224aa4583803af33fcd54f8efccf8ccb4b7e4b366607033372d72616",
            ),
            (
                7,
                "6e5c6f0914f5f49891b514bc1ef8f84734a70a8f74da60a423ae92819157d28a1e2acb6f1383cb2cc2cb62fe2512cfe4",
            ),
            (
                8,
                "46159df3ed954f1ceabd16c8728a3b1fb28e5d4feb821ecd2aeddd2bccce6b70878f8ca1359d444486abd855b62d4d03",
            ),
            (
                9,
                "0606d86e860e24ef7db2dbc4d15d6ead6fd22f2c0433297762103b0fca08d4593941a497ccad6f595dd6697b1a14385a",
            ),
            (
                10,
                "78d1dda3c8853750d48a88dda8988ccfceacd84ef41114999b26ce5d38645585384c948e64cecf95df8df9aa3a09f421",
            ),
            (
                11,
                "1e8b46d5fecc284a961f352a5b05bc52c0ba1da7e3952f0678fa96a2486e8cb757dbb85c3ece93e49e8d6b431a967dc3",
            ),
            (
                12,
                "074653473ebde9466d447e5d89429ad2f0208bcf2013f2b3bd29b1e83b89fc8b6cfe06de045e0e28c4eb302c6099da87",
            ),
            (
                13,
                "69fe7713ec90fbd5ab8c4ef3a8bf0aee763fbd5c214b7a3f935d3e501c1dd6fa3b5fda5bc0992f94f72cbe91229eef81",
            ),
            (
                14,
                "e39dee6281472afb9a9a807cd09ce2d3078bb2a4f641e37f0edc8a88bc0a58a930be2602dbc848f0c0ca0467cdb3ee36",
            ),
            (
                15,
                "ca8350df1a46443e43a0b7e96cb53a22dfb4458e3befb6fc22e2568c595095d2f35d96a630dbe50cc37f1958357c6a57",
            ),
            (
                16,
                "85e21ad8dc2694135b2e810b4fef58d010230bf53fba39486daa6c5622b0f31964f6c3eae419c2dca933030f0ea76d6d",
            ),
            (
                17,
                "f028976b9f100ee273181291e67bee40ba3399d056c2c6f09e00a22a5bfb8ca8dcc90480e23a0f27e409fa20d200dc91",
            ),
            (
                18,
                "15f1eac1d9ba1b403197864451bfb49d90a6187fe5381902a376b3ca4816ed27d1918b402c14d7e1782d777fe77068a5",
            ),
            (
                19,
                "2d1578de9054c1f2f07d9c9071b92263f465811266961f50be5a5f7ee2311b1b3d78ba4aa7c05cac09818365f55f340a",
            ),
        ];
        let migrations: Vec<_> = super::MIGRATOR
            .iter()
            .filter(|migration| migration.version <= 19)
            .collect();
        assert_eq!(migrations.len(), expected.len());
        for (migration, (version, checksum)) in migrations.into_iter().zip(expected) {
            assert_eq!(migration.version, version);
            let actual: String = migration
                .checksum
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect();
            assert_eq!(actual, checksum, "migration {version}");
        }
    }
}
