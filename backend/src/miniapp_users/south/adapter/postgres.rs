use crate::{
    business::{Actor, Error, Result, require, text},
    miniapp_users::{domain::*, south::port::ProfileStore},
};
use chrono::{DateTime, TimeDelta, Utc};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;
pub mod phone;
pub mod registration;
pub mod school_binding;
#[derive(Clone)]
pub struct Repository(pub PgPool);
mod avatars;
mod guards;
mod management_queries;
mod profiles;
mod status;

use guards::audit;
pub use guards::{
    authorize, banned_error, guard_privacy_write, guard_read, guard_session, guard_write,
    guard_write_with_accounts, lock_user, read_user,
};
