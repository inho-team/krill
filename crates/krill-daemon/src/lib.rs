//! Daemon runtime and local session management.

mod bots;
mod browser;
mod chat;
pub mod lock;
pub mod memory;
pub mod orch;
pub mod paths;
pub mod runtime;
pub mod server;
pub mod service;
pub mod store_handle;

mod computer;
mod events;
mod platform;
#[cfg(unix)]
mod remote;
mod viewers;
