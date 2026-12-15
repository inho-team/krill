//! File tabs in the workspace: opening, showing, and closing read-only file views.
//!
//! Which files are open is this client's own state ([`FileTabs`]); the views
//! hold the daemon documents. A view belongs to one connection, so it is made
//! again after a reconnect, and only for the file on screen.

use std::collections::HashMap;
use std::sync::Arc;

use gpui::{AnyElement, Context, Entity, IntoElement, Window, div, prelude::*, rgb};
use krill_client::watch::Phase;
use krill_protocol::layout::Layout;

use super::Workspace;
use crate::file_tabs::{self, FileTabs};
use crate::file_view::FileView;
use crate::tab_row::{TabItem, TabKind};
use crate::text;
use crate::theme;

/// Open file tabs and the views made for them.
#[derive(Default)]
pub(super) struct OpenFiles {
    tabs: FileTabs,
    /// Views by path, with the connection generation they opened their document on.
    views: HashMap<String, (u64, Entity<FileView>)>,
}

impl OpenFiles {
    /// Forgets the spaces no longer in `layout`; dropping their views closes the documents.
    pub(super) fn reconcile(&mut self, layout: &Layout) {
        let gone = self
            .tabs
            .retain_spaces(|id| layout.spaces.iter().any(|space| space.id == id));
        for path in gone {
            let _closed = self.views.remove(&path);
        }
    }
}

impl Workspace {
    /// The file tab on screen in the selected space, if any.
    pub(super) fn shown_file(&self) -> Option<&str> {
        self.files.tabs.shown(self.view.space.as_deref()?)
    }

    /// Goes back to the daemon tabs of `space`.
    pub(super) fn show_daemon_tab(&mut self, space: &str) {
        self.files.tabs.show_daemon(space);
    }

    /// Opens `path` in a file tab of the selected space, or shows its tab if it is open.
    pub(super) fn open_file(
        &mut self,
        path: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(space) = self.view.space.clone() else {
            return;
        };
        let _added = self.files.tabs.open(&space, path);
        self.show_selection(window, cx);
    }

    /// Shows the open file tab of `path`.
    pub(super) fn select_file(
        &mut self,
        path: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(space) = self.view.space.clone() else {
            return;
        };
        if self.files.tabs.select(&space, path) {
            self.show_selection(window, cx);
        }
    }

    /// Closes the file tab of `path`; its document closes when no space has it open.
    pub(super) fn close_file(
        &mut self,
        path: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(space) = self.view.space.clone() else {
            return;
        };
        if self.files.tabs.close(&space, path) {
            let _closed = self.files.views.remove(path);
        }
        self.show_selection(window, cx);
    }

    /// Keeps a view of the shown file on the live connection and drops views of old ones.
    pub(super) fn sync_files(&mut self, cx: &mut Context<'_, Self>) {
        let generation = self.generation;
        if self.phase != Phase::Live {
            return;
        }
        // Documents opened on an earlier connection were closed when it ended.
        self.files
            .views
            .retain(|_, (opened, _)| *opened == generation);
        let Some(path) = self.shown_file().map(str::to_owned) else {
            return;
        };
        if self.files.views.contains_key(&path) {
            return;
        }
        let Some(client) = self.client() else {
            return;
        };
        let view = cx.new(|cx| FileView::new(Arc::clone(&client), path.clone(), cx));
        let _previous = self.files.views.insert(path, (generation, view));
    }

    /// Builds the drawing state of the selected space's file tabs.
    pub(super) fn file_tab_items(&self) -> Vec<TabItem> {
        let Some(space) = self.view.space.as_deref() else {
            return Vec::new();
        };
        let shown = self.files.tabs.shown(space);
        self.files
            .tabs
            .paths(space)
            .iter()
            .map(|path| TabItem {
                id: path.clone(),
                title: file_tabs::title(path).to_owned(),
                dot: None,
                kind: TabKind::File,
                selected: shown == Some(path.as_str()),
            })
            .collect()
    }

    /// Draws the shown file, or `None` when a daemon tab is on screen.
    pub(super) fn render_file(&self) -> Option<AnyElement> {
        let path = self.shown_file()?;
        let view = self
            .files
            .views
            .get(path)
            .filter(|(generation, _)| *generation == self.generation);
        if let Some((_, view)) = view {
            return Some(view.clone().into_any_element());
        }
        let notice = if self.phase == Phase::Live {
            text::editor::OPENING.get()
        } else {
            text::workspace::DISCONNECTED.get()
        };
        Some(
            div()
                .p_3()
                .text_sm()
                .text_color(rgb(theme::MUTED))
                .child(notice)
                .into_any_element(),
        )
    }

    /// Drops every file tab and view, before another machine is shown.
    pub(super) fn forget_files(&mut self) {
        self.files = OpenFiles::default();
    }
}
