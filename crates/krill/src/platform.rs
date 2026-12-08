//! Platform-specific terminal, process, and file operations.

#[cfg(unix)]
mod unix;
#[cfg(not(unix))]
mod windows;

#[cfg(unix)]
pub(crate) use unix::{
    Terminal, core_locked, exec_agent, is_executable, link_codex_auth, process_exists, size,
};
#[cfg(not(unix))]
pub(crate) use windows::{
    Terminal, core_locked, exec_agent, is_executable, link_codex_auth, process_exists, size,
};
