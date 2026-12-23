use crate::business::{Actor, Error, Result, require, text};
use crate::direct_messages::{domain::*, south::port::*};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;
mod authorization;
mod conversations;
mod moderation;
mod pagination;
mod relationships;
mod reports;
mod retention;
mod settings;

use authorization::{audit, lock_accounts, lock_pair, miniapp, platform, read_transaction};
use pagination::{cursor, decode_cursor, uuid};
use settings::enabled;

#[derive(Clone)]
pub struct Repository(pub PgPool);
type Tx<'connection> = Transaction<'connection, Postgres>;
