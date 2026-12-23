use super::{applications, qualifications};
use crate::{
    business::{Actor, Page, Result},
    verifications::{
        domain::own_school,
        south::port::{ApplicationStore, QualificationStore},
    },
};
use serde_json::Value;

#[derive(Clone)]
pub struct Service<A, Q> {
    applications: applications::Service<A>,
    qualifications: qualifications::Service<Q>,
}
impl<A: ApplicationStore, Q: QualificationStore> Service<A, Q> {
    pub fn new(
        applications: applications::Service<A>,
        qualifications: qualifications::Service<Q>,
    ) -> Self {
        Self {
            applications,
            qualifications,
        }
    }
    pub async fn own_list(&self, actor: &Actor, page: &Page) -> Result<(Vec<Value>, Vec<Value>)> {
        let school = own_school(actor)?;
        let items = self.applications.own_list(actor, school, page).await?;
        let qualifications = self.qualifications.own_list(actor, school).await?;
        Ok((items, qualifications))
    }
}
