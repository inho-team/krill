//! Platform-specific terminal and process operations.

#[cfg(unix)]
mod unix;
#[cfg(not(unix))]
mod windows;

#[cfg(unix)]
pub(crate) use unix::{Terminal, core_locked, exec_agent, process_exists, size};
#[cfg(not(unix))]
pub(crate) use windows::{Terminal, core_locked, exec_agent, process_exists, size};
