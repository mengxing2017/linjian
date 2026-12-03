mod admission;
pub mod error;
pub(crate) mod home_reads;
pub mod jsonapi;
mod privacy;

mod router;

pub use router::app_router;
