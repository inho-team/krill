//! Bot registry: named agent identities with a home folder and a Home Chat terminal.
//!
//! Operations take a [`Transaction`](crate::store::Transaction); use
//! [`Store::write`](crate::store::Store::write) for mutations. Timestamps are Unix
//! milliseconds supplied by the caller.

pub mod registry;
