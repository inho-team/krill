//! Daemon-side domain logic for krill.

pub mod agent_cli;
pub mod bots;
pub mod browser;
pub mod editor;
pub mod git;
pub mod holder;
pub mod orch;
pub mod platform;
pub mod prompt;
pub mod push;
pub mod receipts;
pub mod remote;
pub mod replay;
pub mod screen;
pub mod search;
pub mod status;
pub mod store;
pub mod tail;
pub mod terminal_archive;
pub mod text;
pub mod transcript;
pub mod usage;
pub mod wiki;
pub mod worktree;

/// Language server protocol and discovery helpers.
pub mod lsp;
