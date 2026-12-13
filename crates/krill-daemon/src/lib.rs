//! Daemon runtime and local session management.

mod agent_update;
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
mod editor;
mod events;
mod git_ops;
#[cfg(unix)]
mod lsp;
mod platform;
#[cfg(unix)]
mod push;
#[cfg(unix)]
mod remote;
#[cfg(unix)]
mod share;
mod usage;
mod viewers;
mod wiki;
