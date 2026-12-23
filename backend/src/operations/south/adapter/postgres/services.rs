use super::*;
use crate::business::Page;
use crate::operations::domain::services::*;
use chrono::{DateTime, Utc};
mod catalog;
mod management;
mod metrics;
mod reports;
mod shared;
mod shortcut;
mod tags;

pub(super) use catalog::home_catalog;
use catalog::selected;
use shared::*;
use shortcut::*;

struct CommandContext<'scope, 'connection> {
    tx: &'scope mut Transaction<'connection, Postgres>,
    actor: &'scope Actor,
    scope: Option<Uuid>,
}

impl ServiceCatalogStore for Repository {
    async fn run_services(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        c: crate::operations::domain::services::ServiceCommand,
    ) -> Result<Value> {
        let mut tx = if read_command(&c) {
            read_transaction(&self.0).await?
        } else {
            crate::media::south::adapter::lifecycle::begin(&self.0).await?
        };
        let result = execute(&mut tx, a, s, c).await?;
        tx.commit().await?;
        Ok(result)
    }
    async fn services_image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        asset: Uuid,
        version: Option<Uuid>,
        channel: Option<String>,
    ) -> Result<Media> {
        self.download(
            actor,
            school,
            MediaRequest::Service {
                id,
                asset,
                version,
                channel,
            },
        )
        .await
    }
}
pub(super) fn read_command(command: &ServiceCommand) -> bool {
    matches!(
        command,
        ServiceCommand::PostOptions { .. }
            | ServiceCommand::ListTags
            | ServiceCommand::ManageDetail { .. }
            | ServiceCommand::ManageList { .. }
            | ServiceCommand::Catalog(_)
            | ServiceCommand::Detail(_)
            | ServiceCommand::ReadReport { .. }
    )
}

async fn lock_metric_revisions(
    tx: &mut Transaction<'_, Postgres>,
    scope: Option<Uuid>,
) -> Result<()> {
    for id in [Some(Uuid::nil()), scope].into_iter().flatten() {
        sqlx::query("INSERT INTO operation_config_revisions(id) VALUES($1) ON CONFLICT DO NOTHING")
            .bind(id)
            .execute(&mut **tx)
            .await?;
        sqlx::query("SELECT id FROM operation_config_revisions WHERE id=$1 FOR SHARE")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    }
    Ok(())
}
pub(super) async fn media_asset(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Uuid,
    request: (Uuid, Uuid, Option<Uuid>, Option<String>),
) -> Result<Uuid> {
    catalog::media(
        CommandContext {
            tx,
            actor,
            scope: Some(scope),
        },
        request.0,
        request.1,
        request.2,
        request.3,
    )
    .await
}

pub(super) async fn execute(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Option<Uuid>,
    command: ServiceCommand,
) -> Result<Value> {
    if matches!(&command, ServiceCommand::Metric(_)) {
        lock_metric_revisions(tx, scope).await?;
    }
    let context = CommandContext { tx, actor, scope };
    match command {
        ServiceCommand::ListTags => tags::list(context).await,
        ServiceCommand::SaveTag { id, input } => tags::save(context, id, input).await,
        ServiceCommand::PostOptions { search, selected } => {
            management::post_options(context, search, selected).await
        }
        ServiceCommand::ManageDetail { entity, id } => {
            management::manage_detail(context, entity, id).await
        }
        ServiceCommand::ManageList { entity, query } => {
            management::manage_list(context, entity, query).await
        }
        ServiceCommand::Save { entity, id, input } => {
            management::save(context, entity, id, input).await
        }
        ServiceCommand::Delete {
            entity,
            id,
            revision: expected,
        } => management::delete(context, entity, id, expected).await,
        ServiceCommand::Catalog(query) => catalog::catalog(context, query).await,
        ServiceCommand::Detail(id) => catalog::detail(context, id).await,
        ServiceCommand::SetShortcutStatus { id, input } => {
            management::set_status(context, id, input).await
        }
        ServiceCommand::Metric(value) => metrics::record_metric(context, value).await,
        ServiceCommand::Outcome(value) => metrics::record_outcome(context, value).await,
        ServiceCommand::Report(input) => reports::create_report(context, input).await,
        ServiceCommand::ReadReport { id, export, page } => {
            reports::read_report(context, id, export, page).await
        }
    }
}
