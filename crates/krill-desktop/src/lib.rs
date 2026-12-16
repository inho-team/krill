//! Desktop GUI for krill drawn with gpui.

pub mod actions;
pub mod agents;
pub mod banner;
pub mod branch;
pub mod browser;
pub mod browser_view;
pub mod chat;
pub mod chat_view;
pub mod clipboard;
pub mod daemon;
pub mod feed;
pub mod file_tabs;
pub mod file_view;
pub mod files_panel;
pub mod fleet;
pub mod font_size;
pub mod fuzzy;
pub mod git_graph;
pub mod git_panel;
pub mod grid;
pub mod inbox;
pub mod inbox_view;
pub mod input;
pub mod keys;
pub mod machine;
pub mod meter;
pub mod meter_model;
pub mod metrics;
pub mod model;
pub mod pane;
pub mod panel;
pub mod picker;
pub mod quick_open;
pub mod search_panel;
pub mod sheet;
pub mod sidebar;
pub mod status_bar;
pub mod tab_row;
pub mod terminal_view;
pub mod text;
pub mod text_field;
pub mod theme;
pub mod tickets_panel;
pub mod toasts;
pub mod top_bar;
pub mod wheel;
pub mod wiki;
pub mod wiki_view;
pub mod workspace;
pub mod worktrees;

#[cfg(test)]
pub(crate) mod test_support {
    //! Builders shared by the unit tests.

    use krill_client::watch::TrackedTerm;
    use krill_protocol::api::{TermId, TermInfo, TermSize, TermState};

    /// A running shell terminal with no agent state.
    pub(crate) fn tracked(id: TermId) -> TrackedTerm {
        TrackedTerm {
            info: TermInfo {
                id,
                pid: 1,
                label: None,
                agent: None,
                session: None,
                prompt: None,
                cwd: None,
                worktree: None,
                cols: 80,
                rows: 24,
                size: TermSize::default(),
                state: TermState::Running,
                exit_code: None,
                exit_signal: None,
                status: None,
                status_seq: 0,
                holder_pid: 0,
                holder_build: String::new(),
            },
            status_changed_at_ms: None,
        }
    }
}
