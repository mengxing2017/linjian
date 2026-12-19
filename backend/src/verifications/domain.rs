use crate::business::{Actor, Error, Result, require, text};
use chrono::{DateTime, Datelike, FixedOffset, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Business {
    pub subject: String,
    pub name: String,
    pub tax_number: String,
    pub address: String,
    pub scope: String,
}

impl Business {
    pub fn validate(&mut self) -> Result<()> {
        require(
            matches!(self.subject.as_str(), "enterprise" | "individual"),
            "请选择商家主体类型",
        )?;
        self.name = text(&self.name, 1, 200)?;
        self.tax_number = text(&self.tax_number, 1, 64)?;
        self.address = text(&self.address, 1, 300)?;
        self.scope = text(&self.scope, 1, 1000)?;
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Submission {
    pub id: Uuid,
    pub kind: String,
    pub materials: Vec<Uuid>,
    pub student_number: Option<String>,
    pub business: Option<Business>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Decision {
    pub revision: i64,
    pub decision: String,
    pub reason: Option<String>,
}

pub const REVIEW_PERMISSIONS: [(&str, &str); 2] = [
    ("student", "identity.verification.student.review"),
    ("merchant", "identity.verification.merchant.review"),
];

#[derive(Clone, Copy)]
pub enum DecisionScope {
    Owner,
    Platform,
    School(Uuid),
}

pub fn own_school(actor: &Actor) -> Result<Uuid> {
    if actor.is_admin_browser() {
        return Err(Error::Forbidden);
    }
    let school = actor.bound_school_id.ok_or(Error::Forbidden)?;
    actor.authorize(school, "member")?;
    Ok(school)
}

pub fn expires_at(approved: DateTime<Utc>, kind: &str) -> Result<DateTime<Utc>> {
    let zone = FixedOffset::east_opt(8 * 3600).ok_or(Error::Unavailable)?;
    let local = approved.with_timezone(&zone);
    let year = local.year() + if kind == "student" { 4 } else { 5 };
    local
        .with_year(year)
        .or_else(|| local.with_day(28)?.with_year(year))
        .map(|value| value.with_timezone(&Utc))
        .ok_or(Error::Unavailable)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expiry_uses_beijing_anniversary_and_clamps_the_leap_day() {
        let approved = "2096-02-28T20:00:00Z".parse().unwrap();
        assert_eq!(
            expires_at(approved, "student").unwrap(),
            "2100-02-27T20:00:00Z".parse::<DateTime<Utc>>().unwrap()
        );
        assert_eq!(
            expires_at(approved, "merchant").unwrap(),
            "2101-02-27T20:00:00Z".parse::<DateTime<Utc>>().unwrap()
        );
    }
}
