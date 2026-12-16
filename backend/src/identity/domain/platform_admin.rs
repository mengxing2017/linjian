use crate::business::Error;
use uuid::Uuid;

pub enum DeleteBlock {
    CurrentAccount,
    LastAdministrator,
}

impl DeleteBlock {
    pub fn code(&self) -> &'static str {
        match self {
            Self::CurrentAccount => "cannot_delete_self",
            Self::LastAdministrator => "last_platform_admin",
        }
    }
}

impl From<DeleteBlock> for Error {
    fn from(block: DeleteBlock) -> Self {
        match block {
            DeleteBlock::CurrentAccount => Self::CannotDeleteSelf,
            DeleteBlock::LastAdministrator => Self::LastPlatformAdmin,
        }
    }
}

pub fn delete_block(actor: Uuid, target: Uuid, effective_count: i64) -> Option<DeleteBlock> {
    if actor == target {
        Some(DeleteBlock::CurrentAccount)
    } else if effective_count < 2 {
        Some(DeleteBlock::LastAdministrator)
    } else {
        None
    }
}
