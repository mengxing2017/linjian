use crate::source_access::domain::{Fault, Result as SourceResult};
use crate::{
    business::{Actor, Error, Page, Result, text},
    outbox::{
        domain::{ReplayInput, recoverable, retry_seconds, retryable},
        south::port::{Delivery, DeliveryResult, OutboxStore},
    },
};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;
#[derive(Clone)]
pub struct Repository(pub PgPool);

mod admin;
mod delivery;
