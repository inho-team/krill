//! Commit history in the Git panel: the graph, one commit's details, and branch actions.

use gpui::{AppContext, Context, Entity, Subscription, Window};
use krill_client::ClientError;
use krill_client::layout::new_request_id;
use krill_protocol::git::{
    CheckoutParams, CheckoutResult, GIT_BRANCHES, GIT_CHECKOUT, GIT_CHERRY_PICK, GIT_LOG,
    GIT_REVERT, GIT_SHOW_COMMIT, GitBranches, GitCommit, GitShow, GitStatusParams, LogParams,
    LogResult, PickOutcome, PickParams, ShowParams,
};

use super::{Panel, View};
use crate::git_graph::{self, GraphRow};
use crate::git_panel;
use crate::text;
use crate::text_field::{FieldEvent, TextField};

/// Commits read per page.
const PAGE: u32 = 50;

/// What the history list shows.
#[derive(Default)]
pub(super) struct History {
    /// Branch whose history is shown; none for the checked-out one.
    pub(super) rev: Option<String>,
    pub(super) commits: Vec<GitCommit>,
    pub(super) rows: Vec<GraphRow>,
    lanes: Vec<Option<String>>,
    pub(super) state: Listing,
    pub(super) selected: Option<Selected>,
    pub(super) branches: Option<GitBranches>,
    pub(super) menu: Menu,
    /// Bumped on every reload, so pages of an older listing are dropped.
    epoch: u64,
    /// Whether the first page was asked for since the last reset.
    pub(super) asked: bool,
}

/// Loading state of the commit list.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) enum Listing {
    #[default]
    Loading,
    /// Ready; whether another page may follow.
    Ready {
        more: bool,
    },
    /// The next page is being read.
    More,
    Failed(String),
}

/// An open drop-down list in the panel.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum Menu {
    #[default]
    None,
    /// Branches to switch to.
    Checkout,
    /// Branches whose history to show.
    Rev,
}

/// The commit whose details are open.
pub(super) struct Selected {
    pub(super) hash: String,
    pub(super) detail: Detail,
    /// The action waiting for a second press.
    pub(super) confirm: Option<Pick>,
    /// Name field of a branch to create at this commit.
    pub(super) new_branch: Option<(Entity<TextField>, Subscription)>,
}

pub(super) enum Detail {
    Loading,
    Ready(GitShow),
    Failed(String),
}

/// A commit-applying action.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Pick {
    CherryPick,
    Revert,
}

impl Pick {
    pub(super) const fn label(self) -> &'static str {
        match self {
            Self::CherryPick => "Cherry-pick",
            Self::Revert => "Revert",
        }
    }
}

impl Panel {
    /// Shows the changes or the history.
    pub(super) fn show(&mut self, view: View, cx: &mut Context<'_, Self>) {
        if self.view != view {
            self.view = view;
            if view == View::History {
                self.reload_history(cx);
            }
            cx.notify();
        }
    }

    /// Reads the first page of the history and the branch list again.
    pub(super) fn reload_history(&mut self, cx: &mut Context<'_, Self>) {
        let keep = self.history.selected.take();
        let epoch = self.history.epoch + 1;
        self.history = History {
            rev: self.history.rev.take(),
            branches: self.history.branches.take(),
            menu: self.history.menu,
            epoch,
            ..History::default()
        };
        self.history.selected = keep;
        self.load_page(cx);
        self.load_branches(cx);
    }

    /// Reads the next page of commits.
    pub(super) fn load_page(&mut self, cx: &mut Context<'_, Self>) {
        let Some(path) = self.root().map(str::to_owned) else {
            return;
        };
        self.history.asked = true;
        if !self.history.commits.is_empty() {
            self.history.state = Listing::More;
        }
        let epoch = self.history.epoch;
        let params = LogParams {
            path,
            rev: self.history.rev.clone(),
            limit: Some(PAGE),
            skip: u32::try_from(self.history.commits.len()).ok(),
        };
        self.call(
            GIT_LOG,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<LogResult, ClientError>, cx| {
                if this.history.epoch == epoch {
                    this.page_loaded(result);
                    cx.notify();
                }
            },
        );
    }

    fn page_loaded(&mut self, result: Result<LogResult, ClientError>) {
        let history = &mut self.history;
        match result {
            Ok(page) => {
                let more = u32::try_from(page.commits.len()).is_ok_and(|count| count == PAGE);
                let rows = git_graph::layout(
                    page.commits
                        .iter()
                        .map(|commit| (commit.hash.as_str(), commit.parents.as_slice())),
                    &mut history.lanes,
                );
                history.rows.extend(rows);
                history.commits.extend(page.commits);
                history.state = Listing::Ready { more };
            }
            Err(error) => history.state = Listing::Failed(git_panel::error_text(&error)),
        }
    }

    fn load_branches(&mut self, cx: &mut Context<'_, Self>) {
        let Some(path) = self.root().map(str::to_owned) else {
            return;
        };
        self.call(
            GIT_BRANCHES,
            serde_json::to_value(GitStatusParams { path }),
            serde_json::from_value,
            cx,
            |this, result: Result<GitBranches, ClientError>, cx| {
                // Without the list the menus stay empty; the history still works.
                this.history.branches = result.ok();
                cx.notify();
            },
        );
    }

    /// Opens or closes drop-down `menu`.
    pub(super) fn toggle_menu(&mut self, menu: Menu, cx: &mut Context<'_, Self>) {
        self.history.menu = if self.history.menu == menu {
            Menu::None
        } else {
            menu
        };
        if self.history.branches.is_none() {
            self.load_branches(cx);
        }
        cx.notify();
    }

    /// Shows the history of `rev`, or of the checked-out branch.
    pub(super) fn show_rev(&mut self, rev: Option<String>, cx: &mut Context<'_, Self>) {
        self.history.menu = Menu::None;
        self.history.rev = rev;
        self.history.selected = None;
        self.reload_history(cx);
        cx.notify();
    }

    /// Opens the details of commit `hash`, or closes them when they are open.
    pub(super) fn select_commit(&mut self, hash: String, cx: &mut Context<'_, Self>) {
        if self
            .history
            .selected
            .as_ref()
            .is_some_and(|selected| selected.hash == hash)
        {
            self.history.selected = None;
            cx.notify();
            return;
        }
        let Some(path) = self.root().map(str::to_owned) else {
            return;
        };
        self.history.selected = Some(Selected {
            hash: hash.clone(),
            detail: Detail::Loading,
            confirm: None,
            new_branch: None,
        });
        let params = ShowParams {
            path,
            commit: hash.clone(),
        };
        self.call(
            GIT_SHOW_COMMIT,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<GitShow, ClientError>, cx| {
                if let Some(selected) = this.selected_mut(&hash) {
                    selected.detail = match result {
                        Ok(show) => Detail::Ready(show),
                        Err(error) => Detail::Failed(git_panel::error_text(&error)),
                    };
                    cx.notify();
                }
            },
        );
        cx.notify();
    }

    fn selected_mut(&mut self, hash: &str) -> Option<&mut Selected> {
        self.history
            .selected
            .as_mut()
            .filter(|selected| selected.hash == hash)
    }

    /// Applies `pick` to the selected commit on the second press.
    pub(super) fn pick(&mut self, pick: Pick, cx: &mut Context<'_, Self>) {
        let Some(path) = self.root().map(str::to_owned) else {
            return;
        };
        let Some(selected) = self.history.selected.as_mut() else {
            return;
        };
        if selected.confirm != Some(pick) {
            selected.confirm = Some(pick);
            cx.notify();
            return;
        }
        selected.confirm = None;
        if self.busy {
            return;
        }
        self.busy = true;
        self.notice = None;
        let method = match pick {
            Pick::CherryPick => GIT_CHERRY_PICK,
            Pick::Revert => GIT_REVERT,
        };
        let params = PickParams {
            path,
            commits: vec![selected.hash.clone()],
            request_id: new_request_id().ok(),
        };
        self.call(
            method,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<PickOutcome, ClientError>, cx| {
                this.busy = false;
                this.picked(pick, result, cx);
            },
        );
        cx.notify();
    }

    fn picked(
        &mut self,
        pick: Pick,
        result: Result<PickOutcome, ClientError>,
        cx: &mut Context<'_, Self>,
    ) {
        match result {
            Ok(PickOutcome::Done { .. }) => self.say(text::panel::picked(pick.label()), false),
            Ok(PickOutcome::Aborted) => self.say(text::panel::ABORTED.get().to_owned(), false),
            Ok(PickOutcome::Conflict { files, .. }) => {
                self.say(text::panel::pick_conflicted(&files.join(", ")), true);
                // The stopped operation and its buttons live with the changes.
                self.view = View::Changes;
            }
            Err(error) => self.say(git_panel::error_text(&error), true),
        }
        self.refresh(cx);
        if self.view == View::History {
            self.reload_history(cx);
        }
        cx.notify();
    }

    /// Opens the field that names a branch to create at the selected commit.
    pub(super) fn open_new_branch(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(hash) = self.history.selected.as_ref().map(|s| s.hash.clone()) else {
            return;
        };
        let field = cx.new(|cx| {
            TextField::new("", cx)
                .with_placeholder(text::panel::NEW_BRANCH_PLACEHOLDER.get().to_owned())
        });
        let subscription = cx.subscribe(&field, move |this, _, event: &FieldEvent, cx| {
            if let FieldEvent::Submit(name) = event
                && !name.trim().is_empty()
            {
                this.checkout(name.trim().to_owned(), true, Some(hash.clone()), cx);
            }
            if let Some(selected) = this.history.selected.as_mut() {
                selected.new_branch = None;
            }
            cx.notify();
        });
        field.update(cx, |field, cx| field.focus(window, cx));
        if let Some(selected) = self.history.selected.as_mut() {
            selected.new_branch = Some((field, subscription));
        }
        cx.notify();
    }

    /// Switches to `branch`, creating it at `start` when asked.
    pub(super) fn checkout(
        &mut self,
        branch: String,
        create: bool,
        start: Option<String>,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(path) = self.root().map(str::to_owned) else {
            return;
        };
        if self.busy {
            return;
        }
        self.busy = true;
        self.notice = None;
        self.history.menu = Menu::None;
        let params = CheckoutParams {
            path,
            branch,
            create,
            start,
            request_id: new_request_id().ok(),
        };
        self.call(
            GIT_CHECKOUT,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            |this, result: Result<CheckoutResult, ClientError>, cx| {
                this.busy = false;
                match result {
                    Ok(done) => this.say(git_panel::checkout_text(&done), done.warning.is_some()),
                    Err(error) => this.say(git_panel::error_text(&error), true),
                }
                this.pr = super::Pr::Unknown;
                this.history.rev = None;
                this.history.branches = None;
                this.refresh(cx);
                if this.view == View::History {
                    this.reload_history(cx);
                }
                cx.notify();
            },
        );
        cx.notify();
    }
}
