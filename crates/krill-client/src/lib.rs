//! Connects frontends to a local or paired remote Krill daemon.

pub mod attach;
pub mod connect;
pub mod events;
pub mod layout;
pub mod machines;
pub mod watch;

mod connection;
mod editor;
mod error;
mod filesystem;
mod platform;
mod remote;
mod startup;
mod usage;

pub use connect::{Client, ClientError, ConnectOptions};
pub use remote::{Paired, RemoteTarget};
