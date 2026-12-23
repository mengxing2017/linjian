use crate::business::{Actor, Error, Result};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;
#[derive(Clone)]
pub struct Repository(pub PgPool);
impl Repository {
    pub async fn list(&self, a: &Actor) -> Result<Vec<Value>> {
        self.school_list(a).await
    }
    pub async fn bind(&self, a: &Actor, school: Uuid) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        if !a.is_admin_browser() {
            let (_, status, _) =
                crate::miniapp_users::south::adapter::postgres::lock_user(&mut tx, a.id).await?;
            if status != "normal" {
                return Err(Error::MiniappBanned);
            }
            crate::miniapp_users::south::adapter::postgres::guard_session(&mut tx, a).await?;
        }
        let current: Option<Uuid> =
            sqlx::query_scalar("SELECT bound_school_id FROM accounts WHERE id=$1 FOR UPDATE")
                .bind(a.id)
                .fetch_one(&mut *tx)
                .await?;
        if current.is_some_and(|s| s != school) {
            return Err(Error::Forbidden);
        }
        sqlx::query("SELECT id FROM schools WHERE id=$1 AND active FOR SHARE")
            .bind(school)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(Error::SchoolUnavailable)?;
        if !a.is_admin_browser() {
            sqlx::query("UPDATE miniapp_users SET revision=revision+1,updated_at=now() WHERE account_id=$1 AND $2::uuid IS NULL").bind(a.id).bind(current).execute(&mut *tx).await?;
        }
        sqlx::query("UPDATE accounts SET bound_school_id=$2 WHERE id=$1")
            .bind(a.id)
            .bind(school)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO school_memberships VALUES($1,$2,'member') ON CONFLICT DO NOTHING")
            .bind(school)
            .bind(a.id)
            .execute(&mut *tx)
            .await?;
        crate::audit::south::adapter::postgres::record(
            &mut tx,
            a,
            school,
            "school.bind",
            a.id,
            json!({}),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}

impl crate::schools::south::port::ProfileStore for Repository {
    type Files = crate::media::south::adapter::filesystem::Files;
    async fn require_active(&self, school: Uuid) -> Result<()> {
        Repository::require_active(self, school).await
    }
    async fn list(&self, a: &Actor) -> Result<Vec<Value>> {
        Repository::list(self, a).await
    }
    async fn search_schools(
        &self,
        actor: &Actor,
        query: &crate::schools::domain::profile::SchoolQuery,
        platform: bool,
    ) -> Result<Vec<Value>> {
        Self::search_schools(self, actor, query, platform).await
    }
    async fn school_detail(
        &self,
        actor: &Actor,
        school: Uuid,
    ) -> Result<crate::schools::domain::profile::SchoolView> {
        Self::school_detail(self, actor, school).await
    }
    async fn branding(
        &self,
        school: Uuid,
        slot: &str,
        files: Self::Files,
    ) -> Result<(String, Vec<u8>)> {
        Self::branding(self, school, slot, files).await
    }
    async fn save_school(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        input: Value,
    ) -> Result<crate::schools::domain::profile::SchoolView> {
        Self::save_school(self, actor, school, input).await
    }
}
impl crate::schools::south::port::MemberBindingStore for Repository {
    async fn bind(&self, a: &Actor, school: Uuid) -> Result<()> {
        Repository::bind(self, a, school).await
    }
}

pub mod artwork;

pub mod permissions;
pub mod preview;

pub mod profiles;
pub mod school_recommendations;

pub mod blocked_words;
pub mod home_menu;

impl Repository {}
