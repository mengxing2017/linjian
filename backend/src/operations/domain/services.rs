use super::ResourceAction;
use crate::business::{Page, Result, require, text};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

mod target;
pub(super) use target::valid_short_link;
pub use target::{ChannelAction, TargetInput};
mod shortcut;
pub use shortcut::{ShortcutAction, ShortcutIcon, ShortcutInput, VisibilityInput};
mod catalog;
pub mod icons;
pub use catalog::CatalogQuery;
mod metrics;
pub use metrics::{MetricInput, OutcomeInput, ReportInput};
mod command;
pub use command::{ServiceCommand, ServiceTagInput};
mod validation;
use validation::timestamp;
pub use validation::{decode, https_url};
#[cfg(test)]
mod tests;
