//! Workspace handlers that change the shared layout: tabs, splits, closes, renames, moves.

use std::path::PathBuf;

use gpui::{Context, PromptLevel, Window};
use krill_client::layout::edit::{move_tab, pane_at, rename_tab};
use krill_client::layout::save::{self, SaveError};
use krill_client::layout::{EditError, PanePath, new_layout_id};
use krill_client::watch::Phase;
use krill_protocol::layout::{Layout, SplitDir};

use super::Workspace;
use crate::actions::{self, ActionKind, Finished, Outcome, PaneRef, PendingAction};
use crate::text;

/// The desktop reaches its daemon over a local socket, so new shells use the local login shell.
const REMOTE: bool = false;

impl Workspace {
    /// Opens a tab with a new shell in the selected space.
    pub(super) fn new_tab(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(space) = self.selected_space() else {
            return;
        };
        let (space, cwd) = (space.id.clone(), PathBuf::from(&space.path));
        match new_layout_id() {
            Ok(tab) => {
                self.begin_terminal_action(ActionKind::NewTab { space, tab, cwd }, window, cx);
            }
            Err(error) => self.report_now(Some(actions::error_message(&error.into())), cx),
        }
    }

    /// Splits the pane at `path` of the visible tab and shows a new shell in the new half.
    pub(super) fn split(
        &mut self,
        path: PanePath,
        dir: SplitDir,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(cwd) = self
            .selected_space()
            .map(|space| PathBuf::from(&space.path))
        else {
            return;
        };
        let Some((tab, pane)) = self.pane_ref(path) else {
            return;
        };
        self.begin_terminal_action(
            ActionKind::Split {
                tab,
                pane,
                dir,
                cwd,
            },
            window,
            cx,
        );
    }

    /// Asks before closing tab `tab`, or only its pane at `path`, and their terminals.
    pub(super) fn confirm_close(
        &mut self,
        tab: String,
        path: Option<PanePath>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let (detail, pane) = match path {
            Some(path) => {
                let Some((_, pane)) = self.pane_ref(path) else {
                    return;
                };
                (text::workspace::CLOSE_PANE_DETAIL.get(), Some(pane))
            }
            None => (text::workspace::CLOSE_TAB_DETAIL.get(), None),
        };
        let kind = ActionKind::Close { tab, pane };
        let answer = window.prompt(
            PromptLevel::Warning,
            text::workspace::CLOSE_PROMPT.get(),
            Some(detail),
            &[text::workspace::CLOSE.get(), text::workspace::CANCEL.get()],
            cx,
        );
        cx.spawn_in(window, async move |this, cx| {
            if answer.await != Ok(0) {
                return;
            }
            drop(this.update_in(cx, |this, window, cx| {
                this.begin_terminal_action(kind, window, cx);
            }));
        })
        .detach();
    }

    /// Finds the visible tab's pane at `path` as the user sees it now.
    fn pane_ref(&self, path: PanePath) -> Option<(String, PaneRef)> {
        let tab = self.view.active_tab(self.layout.as_ref()?)?;
        let term = pane_at(&tab.root, &path)?;
        let pane = PaneRef {
            path,
            term,
            root: tab.root.clone(),
        };
        Some((tab.id.clone(), pane))
    }

    /// Runs a terminal action unless one is running; a kept retry runs in its place.
    fn begin_terminal_action(
        &mut self,
        kind: ActionKind,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let fresh = match PendingAction::new(kind) {
            Ok(fresh) => fresh,
            Err(error) => {
                self.report_now(Some(actions::error_message(&error.into())), cx);
                return;
            }
        };
        if let Some(pending) = self.queue.start(fresh) {
            self.run_terminal_action(pending, window, cx);
        }
    }

    /// Runs the kept action when the connection has just come back.
    pub(super) fn run_retry(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if let Some(pending) = self.queue.take_retry_on_live() {
            self.run_terminal_action(pending, window, cx);
        }
    }

    fn run_terminal_action(
        &mut self,
        mut pending: PendingAction,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let (Some(client), Some(base)) = (self.client(), self.layout.clone()) else {
            // Offline: the action waits for the connection like one cut off midway.
            self.queue.finish(Outcome::Retry(Box::new(pending)));
            return;
        };
        let op = self.next_op();
        let task = cx.background_executor().spawn(async move {
            let result = actions::run(&client, &mut pending, &base, REMOTE);
            (pending, result)
        });
        cx.spawn_in(window, async move |this, cx| {
            let (pending, result) = task.await;
            drop(this.update_in(cx, |this, window, cx| {
                this.terminal_finished(op, pending, result, window, cx);
            }));
        })
        .detach();
    }

    fn terminal_finished(
        &mut self,
        op: u64,
        pending: PendingAction,
        result: Result<Finished, SaveError>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        match result {
            Ok(finished) => {
                self.queue.finish(Outcome::Done);
                self.show_finished(op, finished, window, cx);
            }
            Err(error) => {
                let retry = error.is_retryable();
                // While reconnecting the status banner already explains the wait.
                if !retry || self.phase == Phase::Live {
                    self.report(op, Some(actions::error_message(&error)));
                }
                let outcome = if retry {
                    Outcome::Retry(Box::new(pending))
                } else {
                    Outcome::Failed
                };
                self.queue.finish(outcome);
            }
        }
        // The connection may have come back while this action ran.
        self.run_retry(window, cx);
        cx.notify();
    }

    fn show_finished(
        &mut self,
        op: u64,
        finished: Finished,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        match finished {
            Finished::Opened { term, layout, .. } => {
                self.adopt(layout);
                // A zoomed pane would hide the new one.
                self.view.zoom = None;
                self.select(term, window, cx);
                self.report(op, None);
            }
            Finished::Closed {
                layout,
                pending_closes,
            } => {
                self.adopt(layout);
                self.report(op, actions::pending_close_message(&pending_closes));
                self.sync_views(window, cx);
                self.focus_terminal(window, cx);
            }
        }
    }

    /// Shows a layout this client saved and offers it to the watch.
    pub(super) fn adopt(&mut self, layout: Layout) {
        if let Some(machine) = &self.machine {
            machine.accept_layout(&layout);
        }
        self.set_layout(layout, false);
        self.drop_stale_rename();
    }

    /// Saves a title for tab `tab`; an empty one clears it.
    pub(super) fn rename(
        &mut self,
        tab: &str,
        title: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        // The edits borrow their arguments in their type, so owned copies are lent per call.
        let (tab, title) = (tab.to_owned(), title.to_owned());
        let edit = move |layout: &Layout| rename_tab(&tab, &title)(layout);
        self.save_edit(edit, None, window, cx);
    }

    /// Moves tab `tab` of the selected space to `index`, counted after taking it out.
    pub(super) fn move_tab(
        &mut self,
        tab: &str,
        index: usize,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(space) = self.view.space.clone() else {
            return;
        };
        let tab = tab.to_owned();
        let edit = move |layout: &Layout| move_tab(&space, &tab, index)(layout);
        self.save_edit(edit, None, window, cx);
    }

    /// Saves `edit` in the background, then shows the result and selects `space` if given.
    pub(super) fn save_edit(
        &mut self,
        edit: impl Fn(&Layout) -> Result<Layout, EditError> + Send + 'static,
        space: Option<String>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let (Some(client), Some(base)) = (self.client(), self.layout.clone()) else {
            self.report_now(
                Some(text::workspace::NOT_CONNECTED_TO_DAEMON.get().to_owned()),
                cx,
            );
            return;
        };
        let op = self.next_op();
        let task = cx
            .background_executor()
            .spawn(async move { save::apply(&client, &base, &edit) });
        cx.spawn_in(window, async move |this, cx| {
            let saved = task.await;
            drop(this.update_in(cx, |this, window, cx| {
                this.edit_saved(op, saved, space, window, cx);
            }));
        })
        .detach();
    }

    fn edit_saved(
        &mut self,
        op: u64,
        saved: Result<Layout, SaveError>,
        space: Option<String>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        match saved {
            Ok(layout) => {
                self.adopt(layout);
                self.report(op, None);
                if let Some(space) = space {
                    self.view.select_space(&space);
                    self.show_selection(window, cx);
                } else {
                    self.sync_views(window, cx);
                }
                self.reveal_saved(window, cx);
            }
            Err(error) => {
                self.sidebar.reveal = None;
                self.report(op, Some(actions::error_message(&error)));
            }
        }
        cx.notify();
    }

    /// Numbers a new operation; only the newest one may set the error banner.
    pub(super) fn next_op(&mut self) -> u64 {
        self.banner.begin()
    }

    /// Shows the result of operation `op` unless a newer operation started since.
    pub(super) fn report(&mut self, op: u64, message: Option<String>) {
        let _: bool = self.banner.finish(op, message);
    }

    /// Shows the result of an operation that ended without reaching the daemon.
    pub(super) fn report_now(&mut self, message: Option<String>, cx: &mut Context<'_, Self>) {
        let _: bool = self.banner.now(message);
        cx.notify();
    }
}
