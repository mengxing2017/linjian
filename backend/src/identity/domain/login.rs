use crate::business::{Error, Result};
use uuid::Uuid;

pub struct LoginAccount {
    pub id: Uuid,
    pub active: bool,
    pub account_kind: String,
    pub password_hash: Option<String>,
}

impl LoginAccount {
    pub fn credentials(self) -> Result<(Uuid, String)> {
        if !self.active || self.account_kind != "ordinary" {
            return Err(Error::LoginAccountUnavailable);
        }
        let hash = self.password_hash.ok_or(Error::LoginAccountUnavailable)?;
        Ok((self.id, hash))
    }
}
