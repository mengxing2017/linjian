use super::secrets;
use crate::business::{Actor, Error, Page, Result, require, text};
use crate::media::south::adapter::filesystem::{Files, digest};
use crate::school_changes::{
    domain::{calendar::review_deadline, policy::Policy},
    south::adapter::private_files,
};
use crate::schools::south::adapter::postgres::permissions::authorize;
use crate::verifications::domain::{
    Decision, DecisionScope, REVIEW_PERMISSIONS, Submission, expires_at, own_school,
};
use crate::verifications::south::port::{ApplicationStore, MaintenanceStore, QualificationStore};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Transaction};
use std::sync::Arc;
use tokio::sync::{OnceCell, Semaphore};
use uuid::Uuid;

#[derive(Clone)]
pub struct Repository {
    pool: PgPool,
    public: Files,
    policy: Arc<Policy>,
    files: Arc<OnceCell<Files>>,
    decode: Arc<Semaphore>,
}

impl Repository {
    pub fn new(pool: PgPool, public: Files, mut policy: Policy) -> Self {
        policy.private_root = public
            .config
            .storage
            .filesystem_root
            .join(".verification-materials");
        policy.review_working_days = 3;
        Self {
            pool,
            public,
            policy: Arc::new(policy),
            files: Arc::new(OnceCell::new()),
            decode: Arc::new(Semaphore::new(2)),
        }
    }
}

mod application_queries;
mod applications;
mod maintenance;
mod materials;
mod qualifications;

use application_queries::{review_audit, school_document, school_kinds};
