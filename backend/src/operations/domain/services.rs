use super::ResourceAction;
use crate::{
    business::{Page, Result, require, text},
    schools::domain::ImageRef,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

mod target;
pub use target::{Channel, ChannelAction, DecisionInput, TargetInput};
mod shortcut;
pub use shortcut::{
    BatchInput, BatchItem, DraftPreviewInput, OverrideInput, Presentation, ShortcutAction,
    ShortcutInput,
};
mod catalog;
pub use catalog::{CatalogQuery, CategoryInput};
mod cooperation;
pub use cooperation::{CooperationInput, PartnerInput};
mod marketing;
pub use marketing::{MarketingEvent, MarketingInput};
mod metrics;
pub use metrics::{MetricInput, OutcomeInput, ReportInput};
mod command;
pub use command::ServiceCommand;
mod validation;
use validation::timestamp;
pub use validation::{decode, https_url};
#[cfg(test)]
mod tests;
