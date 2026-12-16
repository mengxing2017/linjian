use crate::business::{Actor, Result};
use crate::verifications::{
    domain::own_school,
    south::{adapter::postgres::Repository, port::Store},
};
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<R = Repository>(pub R);

impl Service {
    pub fn owner(actor: &Actor) -> Result<(Uuid, Uuid)> {
        Ok((actor.id, own_school(actor)?))
    }
}

impl<R: Store> Service<R> {
    pub fn store(&self) -> &impl Store {
        &self.0
    }

    pub async fn cleanup(&self) -> Result<()> {
        self.0.cleanup().await
    }
}
