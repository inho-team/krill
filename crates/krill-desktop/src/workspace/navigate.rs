//! Workspace handlers behind the sidebar: its tabs, agent groups and worktree switching.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use gpui::{Context, Window};
use krill_client::layout::edit::{add_space, add_tab, pane_path};
use krill_client::layout::new_layout_id;
use krill_client::watch::Phase;
use krill_protocol::api::{Empty, TermId};
use krill_protocol::worktree::{
    REPO_LIST, RepoListResult, WORKTREE_LIST, WorktreeListParams, WorktreeListResult,
};

use super::Workspace;
use crate::actions;
use crate::agents;
use crate::fleet;
use crate::sidebar::{MachineRow, SidebarState, SidebarTab, Spaces, WorktreeRow};
use crate::tab_row::ChromeAction;
use crate::text;
use crate::worktrees::{self, Catalog, Target};

/// Sidebar state that only this client keeps.
#[derive(Default)]
pub(super) struct SidebarView {
    pub(super) tab: SidebarTab,
    /// Keys of folded agent groups.
    pub(super) collapsed: std::collections::HashSet<String>,
    pub(super) catalog: Catalog,
    /// Connection generation the catalog was read on, or is being read on.
    pub(super) catalog_generation: Option<u64>,
    /// Terminal to show once the layout edit that places it is saved.
    pub(super) reveal: Option<TermId>,
    /// Width the user dragged the sidebar to, if any.
    pub(super) width: Option<f32>,
    /// Whether the user folded the sidebar to a rail.
    pub(super) folded: bool,
}

impl SidebarView {
    /// Forgets what belonged to the previous machine; the tab, width and fold stay.
    pub(super) fn forget_machine(&mut self) {
        self.collapsed.clear();
        self.catalog = Catalog::default();
        self.catalog_generation = None;
        self.reveal = None;
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|elapsed| i64::try_from(elapsed.as_millis()).ok())
        .unwrap_or(0)
}

impl Workspace {
    /// Builds what the sidebar draws from the current state.
    pub(super) fn sidebar_state(&self) -> SidebarState<'_> {
        let spaces = self
            .layout
            .as_ref()
            .map_or(&[][..], |layout| layout.spaces.as_slice());
        // Both tabs show the agent count, so the groups are built either way.
        let groups = agents::groups(spaces, &self.terms, now_ms(), self.home.as_deref());
        SidebarState {
            tab: self.sidebar.tab,
            spaces: Spaces {
                spaces,
                selected: self.view.space.as_deref(),
                branch: self.selected_branch(),
            },
            groups,
            collapsed: &self.sidebar.collapsed,
            worktrees: self.worktree_rows(),
            catalog_error: self.sidebar.catalog.error.as_deref(),
            terms: &self.terms,
            selected: self.focused_term(),
            inbox: self.inbox_count(),
            machine: MachineRow {
                name: self.fleet.active_info().map_or_else(
                    || text::workspace::NO_MACHINE.get().to_owned(),
                    fleet::display_name,
                ),
                warning: (self.phase == Phase::Reconnecting).then(|| {
                    self.connection_error
                        .clone()
                        .unwrap_or_else(|| text::workspace::DISCONNECTED.get().to_owned())
                }),
            },
        }
    }

    /// Lists the managed worktrees of the repository holding the selected space.
    fn worktree_rows(&self) -> Option<(String, Vec<WorktreeRow>)> {
        let space = self.selected_space()?;
        let spaces = self.layout.as_ref()?.spaces.as_slice();
        let catalog = &self.sidebar.catalog;
        let repo = catalog.repo_of_space(space)?;
        let rows = catalog
            .worktrees_of(repo.id)
            .into_iter()
            .map(|worktree| WorktreeRow {
                id: worktree.id,
                label: worktrees::label(worktree).to_owned(),
                branch: worktree.branch.clone(),
                status: worktree.status.clone().filter(|status| !status.is_empty()),
                bound: worktrees::bound_space(spaces, worktree).is_some(),
                current: space.worktree == Some(worktree.id)
                    || Path::new(&space.path) == worktree.path,
            })
            .collect();
        Some((repo.name.clone(), rows))
    }

    /// Shows sidebar tab `tab`; the Spaces tab reads the worktree list again.
    pub fn show_sidebar_tab(
        &mut self,
        tab: SidebarTab,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.sidebar.tab = tab;
        if tab == SidebarTab::Spaces {
            self.sidebar.catalog_generation = None;
            self.load_catalog(window, cx);
        }
        cx.notify();
    }

    /// Folds or unfolds the agent group with key `key`.
    pub fn toggle_agent_group(&mut self, key: &str, cx: &mut Context<'_, Self>) {
        if !self.sidebar.collapsed.remove(key) {
            let _: bool = self.sidebar.collapsed.insert(key.to_owned());
        }
        cx.notify();
    }

    /// Reads the repositories and worktrees once per connection, in the background.
    pub(super) fn load_catalog(&mut self, window: &Window, cx: &mut Context<'_, Self>) {
        if self.phase != Phase::Live || self.sidebar.catalog_generation == Some(self.generation) {
            return;
        }
        let Some(client) = self.client() else {
            return;
        };
        let generation = self.generation;
        self.sidebar.catalog_generation = Some(generation);
        let read = cx.background_executor().spawn(async move {
            let repos = client.call::<_, RepoListResult>(REPO_LIST, &Empty {})?;
            let worktrees = client
                .call::<_, WorktreeListResult>(WORKTREE_LIST, &WorktreeListParams { repo: None })?;
            Ok::<_, krill_client::ClientError>(Catalog {
                repos: repos.repos,
                worktrees: worktrees.worktrees,
                error: None,
            })
        });
        cx.spawn_in(window, async move |this, cx| {
            let catalog = read.await.unwrap_or_else(|error| Catalog {
                error: Some(text::workspace::worktrees_not_read(&error)),
                ..Catalog::default()
            });
            drop(this.update_in(cx, |this, _, cx| {
                this.catalog_loaded(generation, catalog, cx);
            }));
        })
        .detach();
    }

    fn catalog_loaded(&mut self, generation: u64, catalog: Catalog, cx: &mut Context<'_, Self>) {
        if self.generation == generation {
            self.sidebar.catalog = catalog;
            cx.notify();
        }
    }

    /// Shows terminal `id`; one that no tab holds opens in a new tab of the selected space.
    pub fn show_terminal(&mut self, id: TermId, window: &mut Window, cx: &mut Context<'_, Self>) {
        let placed = self.layout.as_ref().is_some_and(|layout| {
            layout
                .spaces
                .iter()
                .flat_map(|space| &space.tabs)
                .any(|tab| pane_path(&tab.root, id).is_some())
        });
        if placed {
            self.select(id, window, cx);
            return;
        }
        let Some(space) = self.view.space.clone() else {
            self.report_now(Some(text::workspace::PICK_SPACE_FIRST.get().to_owned()), cx);
            return;
        };
        match new_layout_id() {
            Ok(tab) => {
                self.sidebar.reveal = Some(id);
                let edit = move |layout: &_| add_tab(&space, Some(id), tab.clone())(layout);
                self.save_edit(edit, None, window, cx);
            }
            Err(error) => self.report_now(Some(actions::error_message(&error.into())), cx),
        }
    }

    /// Shows the space of worktree `id`, adding one bound to it if none exists.
    pub fn open_worktree(&mut self, id: i64, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(layout) = self.layout.as_ref() else {
            return;
        };
        let Some(worktree) = self.sidebar.catalog.worktrees.iter().find(|wt| wt.id == id) else {
            return;
        };
        match worktrees::target(&layout.spaces, worktree) {
            Target::Existing(space) => {
                self.chrome_action(ChromeAction::SelectSpace(space), window, cx);
            }
            Target::New {
                path,
                name,
                worktree,
            } => match new_layout_id() {
                Ok(space) => {
                    let id = space.clone();
                    let edit = move |layout: &_| {
                        add_space(&path, &name, id.clone(), Some(worktree))(layout)
                    };
                    self.save_edit(edit, Some(space), window, cx);
                }
                Err(error) => self.report_now(Some(actions::error_message(&error.into())), cx),
            },
        }
    }

    /// Shows the terminal waiting on a saved edit, if any.
    pub(super) fn reveal_saved(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if let Some(id) = self.sidebar.reveal.take() {
            self.select(id, window, cx);
        }
    }
}
