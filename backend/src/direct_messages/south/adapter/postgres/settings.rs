use super::*;

const SETTINGS_ID: Uuid = Uuid::from_u128(0x00000000000040008000000000000002);

pub(super) async fn enabled(tx: &mut Tx<'_>, lock: bool) -> Result<bool> {
    let query = if lock {
        "SELECT enabled FROM dm_settings WHERE singleton FOR SHARE"
    } else {
        "SELECT enabled FROM dm_settings WHERE singleton"
    };
    Ok(sqlx::query_scalar(query).fetch_one(&mut **tx).await?)
}

async fn settings(tx: &mut Tx<'_>) -> Result<Value> {
    Ok(sqlx::query_scalar("SELECT jsonb_build_object('enabled',enabled,'revision',revision,'changed_at',changed_at,'include_prior_history',include_prior_history) FROM dm_settings WHERE singleton")
        .fetch_one(&mut **tx).await?)
}

async fn change_settings(tx: &mut Tx<'_>, actor: &Actor, change: SettingsChange) -> Result<Value> {
    require(change.revision >= 0, "设置版本无效")?;
    sqlx::query("SELECT singleton FROM dm_settings WHERE singleton FOR UPDATE")
        .execute(&mut **tx)
        .await?;
    let previous = settings(tx).await?;
    let include_history = change
        .include_prior_history
        .unwrap_or(previous["include_prior_history"] == true);
    if previous["enabled"] == change.enabled && previous["include_prior_history"] == include_history
    {
        return Ok(previous);
    }
    if (change.enabled || change.include_prior_history.is_some())
        && previous["revision"] != change.revision
    {
        return Err(Error::Conflict);
    }
    sqlx::query("UPDATE dm_settings SET enabled=$1,include_prior_history=$2,revision=revision+1,changed_at=CASE WHEN enabled<>$1 THEN clock_timestamp() ELSE changed_at END,changed_by=CASE WHEN enabled<>$1 THEN $3 ELSE changed_by END WHERE singleton")
        .bind(change.enabled).bind(include_history).bind(actor.id).execute(&mut **tx).await?;
    let current = settings(tx).await?;
    audit(
        tx,
        actor,
        "dm.settings.update",
        SETTINGS_ID,
        json!({"before":previous,"after":current}),
    )
    .await?;
    Ok(current)
}

impl SettingsStore for Repository {
    async fn settings(&self, actor: &Actor, command: SettingsCommand) -> Result<Value> {
        let mut tx = self.0.begin().await?;
        let result = match command {
            SettingsCommand::Availability => {
                miniapp(&mut tx, actor).await?;
                sqlx::query_scalar("SELECT jsonb_build_object('enabled',enabled,'revision',revision) FROM dm_settings WHERE singleton").fetch_one(&mut *tx).await?
            }
            SettingsCommand::Settings => {
                platform(&mut tx, actor, None).await?;
                settings(&mut tx).await?
            }
            SettingsCommand::ChangeSettings(change) => {
                platform(&mut tx, actor, None).await?;
                change_settings(&mut tx, actor, change).await?
            }
        };
        tx.commit().await?;
        Ok(result)
    }
}
