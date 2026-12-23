use crate::{
    business::{Actor, Error, Result, require},
    statistics::{
        domain::*,
        south::port::{ActivityStore, ReportStore},
    },
};
use chrono::{DateTime, Duration, Utc};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;
#[derive(Clone)]
pub struct Repository(pub PgPool, pub crate::statistics::config::Config);
async fn authorize(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    school: Option<Uuid>,
    permission: &str,
) -> Result<()> {
    if !a.is_admin_browser() {
        return Err(Error::Forbidden);
    }
    let admin: bool =
        sqlx::query_scalar("SELECT platform_admin FROM accounts WHERE id=$1 AND active")
            .bind(a.id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(Error::Unauthorized)?;
    if admin {
        return Ok(());
    }
    let s = school.ok_or(Error::Forbidden)?;
    let permitted: bool = sqlx::query_scalar("SELECT forum_has_permission($1,$2,$3)")
        .bind(a.id)
        .bind(s)
        .bind(permission)
        .fetch_one(&mut **tx)
        .await?;
    if permitted {
        Ok(())
    } else {
        Err(Error::Forbidden)
    }
}

mod coverage;
mod metrics;
mod report;
mod snapshot;
mod validate_activity;
use coverage::coverage;
use metrics::aggregate;

impl ActivityStore for Repository {
    async fn validate_activity(&self, actor: &Actor, input: &ActivityInput) -> Result<()> {
        Repository::validate_activity(self, actor, input).await
    }
}

impl ReportStore for Repository {
    async fn report(&self, actor: &Actor, school: Option<Uuid>, query: Query) -> Result<Report> {
        Repository::report(self, actor, school, query).await
    }
    async fn snapshot(&self, actor: &Actor, school: Option<Uuid>, id: Uuid) -> Result<Report> {
        Repository::snapshot(self, actor, school, id).await
    }
}
