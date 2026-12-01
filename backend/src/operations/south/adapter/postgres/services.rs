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

pub(super) async fn execute(
    repository: &Repository,
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Option<Uuid>,
    command: ServiceCommand,
) -> Result<Value> {
    let preview_command = matches!(&command, ServiceCommand::Preview(_));
    if matches!(
        &command,
        ServiceCommand::Catalog(_)
            | ServiceCommand::Preview(_)
            | ServiceCommand::Detail(_)
            | ServiceCommand::Resolve { .. }
            | ServiceCommand::Media { .. }
            | ServiceCommand::ManageList { .. }
            | ServiceCommand::ManageDetail { .. }
            | ServiceCommand::Options
            | ServiceCommand::Metric(_)
    ) {
        revision(tx, None, false).await?;
        sqlx::query("SELECT id FROM operation_config_revisions WHERE id=$1 FOR SHARE")
            .bind(Uuid::nil())
            .fetch_one(&mut **tx)
            .await?;
        if let Some(school) = scope {
            revision(tx, Some(school), false).await?;
            sqlx::query("SELECT id FROM operation_config_revisions WHERE id=$1 FOR SHARE")
                .bind(school)
                .fetch_one(&mut **tx)
                .await?;
        }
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
        ServiceCommand::Media {
            id,
            asset: expected_asset,
            version: expected_version,
            channel,
        } => catalog::media(context, id, expected_asset, expected_version, channel).await,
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
