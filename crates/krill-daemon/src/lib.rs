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
#[cfg(unix)]
#[cfg_attr(
    not(test),
    expect(dead_code, reason = "Internal LSP types are used by later RPC wiring")
)]
mod lsp;
mod platform;
#[cfg(unix)]
mod push;
#[cfg(unix)]
mod remote;
mod usage;
mod viewers;
