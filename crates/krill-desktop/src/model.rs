//! Pure screen state for the shared space, tab, and split layout.

use std::collections::HashMap;
use std::path::Path;

use krill_client::layout::PanePath;
use krill_client::layout::edit::panes;
use krill_client::watch::TrackedTerm;
use krill_protocol::api::{TermInfo, TermState};
use krill_protocol::layout::{Layout, Space, Tab};

use crate::text;

/// Which space, tab, and pane this client is looking at.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct View {
    /// Selected space identifier.
    pub space: Option<String>,
    active_tab: HashMap<String, String>,
    /// Pane with keyboard focus in the visible tab.
    pub focus: Option<PanePath>,
    /// Pane shown full size in the visible tab.
    pub zoom: Option<PanePath>,
    // Last known position of each space's active tab, used to pick a neighbour when it vanishes.
    tab_index: HashMap<String, usize>,
}

impl View {
    /// Drops selections that no longer exist in `layout` and picks neighbours.
    ///
    /// A removed active tab is replaced by the tab now at its old position (or the last tab),
    /// a removed space by the first space. Focus and zoom are cleared when the visible tab
    /// changes or their pane is gone.
    pub fn reconcile(&mut self, layout: &Layout) {
        let before = self.visible_tab_id();
        if !self
            .space
            .as_deref()
            .is_some_and(|id| layout.spaces.iter().any(|space| space.id == id))
        {
            self.space = layout.spaces.first().map(|space| space.id.clone());
        }
        self.active_tab
            .retain(|id, _| layout.spaces.iter().any(|space| &space.id == id));
        self.tab_index
            .retain(|id, _| layout.spaces.iter().any(|space| &space.id == id));
        for space in &layout.spaces {
            self.reconcile_space(space);
        }
        if self.visible_tab_id() != before {
            self.focus = None;
            self.zoom = None;
        }
        self.drop_missing_panes(layout);
    }

    fn reconcile_space(&mut self, space: &Space) {
        let current = self
            .active_tab
            .get(&space.id)
            .and_then(|id| space.tabs.iter().position(|tab| &tab.id == id));
        let index = current.or_else(|| {
            let last = self.tab_index.get(&space.id).copied().unwrap_or(0);
            space.tabs.len().checked_sub(1).map(|max| last.min(max))
        });
        if let Some((index, tab)) =
            index.and_then(|index| space.tabs.get(index).map(|tab| (index, tab)))
        {
            tab.id
                .clone_into(self.active_tab.entry(space.id.clone()).or_default());
            *self.tab_index.entry(space.id.clone()).or_default() = index;
        } else {
            self.active_tab.retain(|id, _| *id != space.id);
            self.tab_index.retain(|id, _| *id != space.id);
        }
    }

    fn drop_missing_panes(&mut self, layout: &Layout) {
        let Some(tab) = self.active_tab(layout) else {
            self.focus = None;
            self.zoom = None;
            return;
        };
        let paths: Vec<PanePath> = panes(&tab.root).into_iter().map(|(path, _)| path).collect();
        if self
            .focus
            .as_ref()
            .is_some_and(|path| !paths.contains(path))
        {
            self.focus = None;
        }
        if self.zoom.as_ref().is_some_and(|path| !paths.contains(path)) {
            self.zoom = None;
        }
    }

    fn visible_tab_id(&self) -> Option<(String, String)> {
        let space = self.space.as_ref()?;
        Some((space.clone(), self.active_tab.get(space)?.clone()))
    }

    /// Returns the tab being shown in the selected space.
    #[must_use]
    pub fn active_tab<'a>(&self, layout: &'a Layout) -> Option<&'a Tab> {
        let space_id = self.space.as_ref()?;
        let tab_id = self.active_tab.get(space_id)?;
        let space = layout.spaces.iter().find(|space| &space.id == space_id)?;
        space.tabs.iter().find(|tab| &tab.id == tab_id)
    }

    /// Selects a space and clears focus and zoom when it differs from the current one.
    pub fn select_space(&mut self, id: &str) {
        if self.space.as_deref() != Some(id) {
            self.space = Some(id.to_owned());
            self.focus = None;
            self.zoom = None;
        }
    }

    /// Selects `space` and makes `tab` its active tab.
    ///
    /// The tab's position is learned at the next [`View::reconcile`].
    pub fn select_tab(&mut self, space: &str, tab: &str) {
        let changed = self.space.as_deref() != Some(space)
            || self.active_tab.get(space).map(String::as_str) != Some(tab);
        self.space = Some(space.to_owned());
        tab.clone_into(self.active_tab.entry(space.to_owned()).or_default());
        self.tab_index.retain(|id, _| id != space);
        if changed {
            self.focus = None;
            self.zoom = None;
        }
    }

    /// Moves keyboard focus to `path`.
    pub fn focus_pane(&mut self, path: PanePath) {
        self.focus = Some(path);
    }

    /// Zooms `path`, or restores the full layout if it is already zoomed.
    pub fn toggle_zoom(&mut self, path: PanePath) {
        if self.zoom.as_ref() == Some(&path) {
            self.zoom = None;
        } else {
            self.focus = Some(path.clone());
            self.zoom = Some(path);
        }
    }
}

/// Returns the label, else the agent name, else a default name built from the id.
#[must_use]
pub fn terminal_title(info: &TermInfo) -> String {
    info.label
        .clone()
        .filter(|label| !label.is_empty())
        .or_else(|| info.agent.map(|agent| format!("{agent:?}")))
        .unwrap_or_else(|| text::shell::terminal_name(info.id))
}

/// Returns the tab's own title, else its first pane's terminal title, else a default name.
#[must_use]
pub fn tab_title(tab: &Tab, terms: &[TrackedTerm]) -> String {
    if let Some(title) = tab.title.as_ref().filter(|title| !title.is_empty()) {
        return title.clone();
    }
    panes(&tab.root)
        .first()
        .and_then(|(_, term)| *term)
        .and_then(|id| terms.iter().find(|tracked| tracked.info.id == id))
        .map_or_else(
            || text::shell::TERMINAL.get().to_owned(),
            |tracked| terminal_title(&tracked.info),
        )
}

/// Shortens `path` to `~/…` when it is under `home`.
#[must_use]
pub fn short_path(path: &Path, home: &Path) -> String {
    match path.strip_prefix(home) {
        Ok(rest) if rest.as_os_str().is_empty() => "~".to_owned(),
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => path.display().to_string(),
    }
}

/// Returns whether a terminal in `state` is starting or running.
#[must_use]
pub fn is_running(state: TermState) -> bool {
    matches!(state, TermState::Starting | TermState::Running)
}

/// Describes how a finished terminal ended, or `None` if it has not exited.
#[must_use]
pub fn exit_text(info: &TermInfo) -> Option<String> {
    if let Some(code) = info.exit_code {
        Some(text::shell::exited_with_code(code))
    } else {
        info.exit_signal.map(text::shell::exited_with_signal)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use krill_protocol::api::{AgentKind, TermSize};
    use krill_protocol::layout::Node;

    fn pane(term: Option<u32>) -> Node {
        Node::Pane { term }
    }

    fn tab(id: &str, root: Node) -> Tab {
        Tab {
            id: id.into(),
            title: None,
            root,
        }
    }

    fn space(id: &str, tabs: Vec<Tab>) -> Space {
        Space {
            id: id.into(),
            name: id.into(),
            path: "/p".into(),
            worktree: None,
            tabs,
        }
    }

    fn layout(spaces: Vec<Space>) -> Layout {
        Layout { rev: 1, spaces }
    }

    fn info(id: u32) -> TermInfo {
        TermInfo {
            id,
            pid: 0,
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
        }
    }

    fn three_tabs() -> Layout {
        layout(vec![space(
            "s1",
            vec![
                tab("t1", pane(None)),
                tab("t2", pane(None)),
                tab("t3", pane(None)),
            ],
        )])
    }

    #[test]
    fn first_layout_selects_first_space_and_tab() {
        let layout = three_tabs();
        let mut view = View::default();
        view.reconcile(&layout);
        assert_eq!(view.space.as_deref(), Some("s1"));
        assert_eq!(view.active_tab(&layout).map(|t| t.id.as_str()), Some("t1"));
    }

    #[test]
    fn active_tab_falls_back_when_removed() {
        let mut view = View::default();
        view.reconcile(&three_tabs());
        view.select_tab("s1", "t2");
        view.reconcile(&three_tabs());
        let without_t2 = layout(vec![space(
            "s1",
            vec![tab("t1", pane(None)), tab("t3", pane(None))],
        )]);
        view.reconcile(&without_t2);
        assert_eq!(
            view.active_tab(&without_t2).map(|t| t.id.as_str()),
            Some("t3")
        );
        let only_t1 = layout(vec![space("s1", vec![tab("t1", pane(None))])]);
        view.reconcile(&only_t1);
        assert_eq!(view.active_tab(&only_t1).map(|t| t.id.as_str()), Some("t1"));

        let mut view = View::default();
        view.reconcile(&three_tabs());
        view.select_tab("s1", "t3");
        view.reconcile(&three_tabs());
        let without_t3 = layout(vec![space(
            "s1",
            vec![tab("t1", pane(None)), tab("t2", pane(None))],
        )]);
        view.reconcile(&without_t3);
        assert_eq!(
            view.active_tab(&without_t3).map(|t| t.id.as_str()),
            Some("t2")
        );
    }

    #[test]
    fn focus_and_zoom_cleared_when_pane_disappears() {
        let split = Node::Split {
            dir: krill_protocol::layout::SplitDir::Row,
            ratio: 0.5,
            a: Box::new(pane(Some(1))),
            b: Box::new(pane(Some(2))),
        };
        let before = layout(vec![space("s1", vec![tab("t1", split)])]);
        let mut view = View::default();
        view.reconcile(&before);
        view.focus_pane(vec![1]);
        view.toggle_zoom(vec![1]);
        view.reconcile(&before);
        assert_eq!(view.zoom, Some(vec![1]));
        let after = layout(vec![space("s1", vec![tab("t1", pane(Some(1)))])]);
        view.reconcile(&after);
        assert_eq!(view.focus, None);
        assert_eq!(view.zoom, None);
    }

    #[test]
    fn removed_space_selects_first_space() {
        let both = layout(vec![
            space("s1", vec![tab("t1", pane(None))]),
            space("s2", vec![tab("t2", pane(None))]),
        ]);
        let mut view = View::default();
        view.reconcile(&both);
        view.select_space("s2");
        view.reconcile(&both);
        let only_first = layout(vec![space("s1", vec![tab("t1", pane(None))])]);
        view.reconcile(&only_first);
        assert_eq!(view.space.as_deref(), Some("s1"));
        assert_eq!(
            view.active_tab(&only_first).map(|t| t.id.as_str()),
            Some("t1")
        );
        view.reconcile(&layout(Vec::new()));
        assert_eq!(view.space, None);
    }

    #[test]
    fn tab_title_prefers_title_then_first_pane_terminal() {
        let mut named = info(7);
        named.label = Some("빌드".into());
        let terms = vec![TrackedTerm {
            info: named,
            status_changed_at_ms: None,
        }];
        let mut tab = tab("t1", pane(Some(7)));
        assert_eq!(tab_title(&tab, &terms), "빌드");
        tab.title = Some("내 탭".into());
        assert_eq!(tab_title(&tab, &terms), "내 탭");
        tab.title = None;
        tab.root = pane(Some(9));
        assert_eq!(tab_title(&tab, &terms), "터미널");
        let mut agent = info(3);
        agent.agent = Some(AgentKind::Claude);
        assert_eq!(terminal_title(&agent), "Claude");
        assert_eq!(terminal_title(&info(3)), "터미널 3");
    }

    #[test]
    fn short_path_replaces_home() {
        let home = Path::new("/Users/a");
        assert_eq!(short_path(Path::new("/Users/a/x/y"), home), "~/x/y");
        assert_eq!(short_path(Path::new("/Users/a"), home), "~");
        assert_eq!(short_path(Path::new("/Users/ab/x"), home), "/Users/ab/x");
        assert_eq!(short_path(Path::new("/opt/x"), home), "/opt/x");
    }

    #[test]
    fn exit_text_reports_code_or_signal() {
        let mut term = info(1);
        assert_eq!(exit_text(&term), None);
        term.exit_code = Some(2);
        assert_eq!(exit_text(&term).as_deref(), Some("완료 (코드 2)"));
        term.exit_code = None;
        term.exit_signal = Some(9);
        assert_eq!(exit_text(&term).as_deref(), Some("완료 (신호 9)"));
    }

    #[test]
    fn only_starting_or_running_counts_as_running() {
        assert!(is_running(TermState::Starting));
        assert!(is_running(TermState::Running));
        assert!(!is_running(TermState::Exited));
        assert!(!is_running(TermState::Unreachable));
    }
}
