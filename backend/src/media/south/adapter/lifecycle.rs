//! Transaction-local policy and a dedicated connection for file/backup coordination.
use crate::business::{Error, Result};
use sqlx::{PgConnection, PgPool, Postgres, Transaction};

const FILE_LOCK: i64 = 78_234_610_246;

pub async fn configure(connection: &mut PgConnection, hours: i64) -> Result<()> {
    if !(1..=168).contains(&hours) {
        return Err(Error::Invalid("图片清理宽限期无效".into()));
    }
    sqlx::query("SELECT set_config('linjian.media_orphan_grace_hours',$1,true)")
        .bind(hours.to_string())
        .execute(connection)
        .await?;
    Ok(())
}
pub async fn begin(pool: &PgPool) -> Result<Transaction<'static, Postgres>> {
    let hours =
        crate::media::config::Config::orphan_grace_hours_from_env().map_err(Error::Invalid)?;
    let mut tx = crate::observability::database::begin(pool).await?;
    configure(&mut tx, hours).await?;
    Ok(tx)
}

pub struct FileLock {
    pub connection: sqlx::pool::PoolConnection<Postgres>,
    shared: bool,
    key: i64,
    _checkout: crate::observability::database::Checkout,
}
impl FileLock {
    pub async fn shared(pool: &PgPool) -> Result<Self> {
        Self::shared_key(pool, FILE_LOCK).await
    }
    pub(crate) async fn shared_key(pool: &PgPool, key: i64) -> Result<Self> {
        let mut connection = crate::observability::database::acquire(pool).await?;
        let checkout = crate::observability::database::Checkout::new("file_lock");
        connection.close_on_drop();
        sqlx::query("SELECT pg_advisory_lock_shared($1)")
            .bind(key)
            .execute(&mut *connection)
            .await?;
        Ok(Self {
            connection,
            shared: true,
            key,
            _checkout: checkout,
        })
    }
    pub async fn try_exclusive(pool: &PgPool) -> Result<Option<Self>> {
        Self::try_exclusive_key(pool, FILE_LOCK).await
    }
    pub(crate) async fn try_exclusive_key(pool: &PgPool, key: i64) -> Result<Option<Self>> {
        let mut connection = crate::observability::database::acquire(pool).await?;
        let checkout = crate::observability::database::Checkout::new("file_lock");
        connection.close_on_drop();
        let locked: bool = sqlx::query_scalar("SELECT pg_try_advisory_lock($1)")
            .bind(key)
            .fetch_one(&mut *connection)
            .await?;
        Ok(locked.then_some(Self {
            connection,
            shared: false,
            key,
            _checkout: checkout,
        }))
    }
    pub async fn release(mut self) -> Result<()> {
        let sql = if self.shared {
            "SELECT pg_advisory_unlock_shared($1)"
        } else {
            "SELECT pg_advisory_unlock($1)"
        };
        sqlx::query(sql)
            .bind(self.key)
            .execute(&mut *self.connection)
            .await?;
        self.connection.close().await?;
        Ok(())
    }
}
