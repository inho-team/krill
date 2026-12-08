//! Connects frontends to a local Krill daemon.

pub mod attach;
pub mod connect;
pub mod events;

mod connection;
mod error;
mod platform;
mod startup;

pub use connect::{Client, ClientError, ConnectOptions};
