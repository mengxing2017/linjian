use sqlx::{
    PgPool,
    migrate::{MigrateError, Migrator},
};

pub static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

pub async fn migrate(pool: &PgPool) -> Result<(), MigrateError> {
    let mut connection = pool.acquire().await?;
    connection.close_on_drop();
    MIGRATOR.run_direct(None, &mut *connection, false).await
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
