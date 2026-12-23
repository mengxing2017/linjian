use crate::operations::domain::{
    CustomerCommand, FeedbackCommand, MAX_HOME_BANNERS, Media, ResourceAction, ResourceCommand,
};
use crate::{
    business::{Actor, Error, Result, require},
    operations::south::port::*,
    schools::{domain::ImageRef, south::adapter::postgres::preview},
};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;
mod customer_contact;
mod display;
mod feedback;
mod home_entries;
mod home_popups;
mod media;
mod metrics_maintenance;
mod resources;
mod services;
mod transactions;

use customer_contact::customer;
use media::{MediaRequest, check_image, check_qr};
pub use resources::effective_resources;
use resources::{RESOURCE_VIEW, check_action, effective_resources_with, needle};
use transactions::{audit, auth, auth_read, read_transaction, school};

#[derive(Clone)]
pub struct Repository(
    pub PgPool,
    pub crate::media::south::adapter::filesystem::Files,
);
