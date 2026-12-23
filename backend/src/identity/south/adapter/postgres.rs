use sqlx::PgPool;

mod browser_sessions;
mod credentials;
pub mod lifecycle;
mod managed_accounts;
mod persistent_sessions;
mod request_auth;

#[derive(Clone)]
pub struct Repository(pub PgPool);
