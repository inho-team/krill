//! IDE engine for krill: editor, LSP, git, worktrees, search and terminal holder.

pub mod editor;
pub mod filesystem;
pub mod git;
pub mod holder;
pub mod screen;
pub mod search;
pub mod terminal_archive;
pub mod worktree;

/// Language server protocol and discovery helpers.
pub mod lsp;
