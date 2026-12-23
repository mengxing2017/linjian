use sqlx::PgPool;

mod connections;
mod credentials;
mod school_bindings;

#[derive(Clone)]
pub struct Repository(pub PgPool);
