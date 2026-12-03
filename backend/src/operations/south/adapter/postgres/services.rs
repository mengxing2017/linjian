use super::*;
use crate::business::Page;
use crate::operations::domain::services::*;
use chrono::{DateTime, Utc};
mod catalog;
mod management;
mod marketing;
mod metrics;
mod reports;
mod shared;
mod shortcut;
mod target;

pub(super) use catalog::home_catalog;
use catalog::{select, selected};
use management::*;
use shared::*;
use shortcut::*;
use target::*;

struct CommandContext<'scope, 'connection> {
    repository: &'scope Repository,
    tx: &'scope mut Transaction<'connection, Postgres>,
    actor: &'scope Actor,
    scope: Option<Uuid>,
}
pub(super) fn read_command(command: &ServiceCommand) -> bool {
    matches!(
        command,
        ServiceCommand::Options
            | ServiceCommand::ManageDetail { .. }
            | ServiceCommand::ManageList { .. }
            | ServiceCommand::Catalog(_)
            | ServiceCommand::Detail(_)
            | ServiceCommand::Resolve { .. }
            | ServiceCommand::Preview(_)
            | ServiceCommand::ReadReport { .. }
            | ServiceCommand::Marketing
            | ServiceCommand::MarketingSettings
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
    repository: &Repository,
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Uuid,
    request: (Uuid, Uuid, Option<Uuid>, Option<String>),
) -> Result<Uuid> {
    catalog::media(
        CommandContext {
            repository,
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
    repository: &Repository,
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Option<Uuid>,
    command: ServiceCommand,
) -> Result<Value> {
    let preview_command = matches!(&command, ServiceCommand::Preview(_));
    if matches!(&command, ServiceCommand::Metric(_)) {
        lock_metric_revisions(tx, scope).await?;
    }
    let context = CommandContext {
        repository,
        tx,
        actor,
        scope,
    };
    match command {
        ServiceCommand::Options => management::options(context).await,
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
        ServiceCommand::TargetDecision { id, input } => target::decide(context, id, input).await,
        ServiceCommand::Catalog(query) | ServiceCommand::Preview(query) => {
            catalog::catalog(context, query, preview_command).await
        }
        ServiceCommand::Detail(id) => catalog::detail(context, id).await,
        ServiceCommand::Resolve {
            id,
            version,
            channel,
        } => catalog::resolve(context, id, version, channel).await,
        ServiceCommand::DraftPreview(input) => shortcut::draft_preview(context, input).await,
        ServiceCommand::Override { id, input } => shortcut::overlay(context, id, input).await,
        ServiceCommand::Reset {
            id,
            revision: expected,
        } => shortcut::reset(context, id, expected).await,
        ServiceCommand::Batch { reorder, input } => shortcut::batch(context, reorder, input).await,
        ServiceCommand::Metric(value) => metrics::record_metric(context, value).await,
        ServiceCommand::Outcome(value) => metrics::record_outcome(context, value).await,
        ServiceCommand::Report(input) => reports::create_report(context, input).await,
        ServiceCommand::ReadReport { id, export, page } => {
            reports::read_report(context, id, export, page).await
        }
        ServiceCommand::Marketing => marketing::catalog(context).await,
        ServiceCommand::MarketingSettings => marketing::settings(context).await,
        ServiceCommand::MarketingEvent(value) => marketing::record_event(context, value).await,
        ServiceCommand::MarketingSetting {
            id,
            revision: expected,
            enabled,
        } => marketing::save_setting(context, id, expected, enabled).await,
    }
}
