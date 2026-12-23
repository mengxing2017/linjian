pub mod connections;
pub mod school_bindings;
#[cfg(test)]
mod tests;
pub use crate::source_access::domain::school_binding::{
    BindingInput, SchoolRoute, SchoolRouteSettings,
};
pub use connections::{ConnectionInput, ConnectionSettings};
