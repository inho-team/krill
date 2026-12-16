//! File tabs in the workspace: opening, showing, and closing file editors.
//!
//! Which files are open is this client's own state ([`FileTabs`]); the views
//! hold the daemon documents. A view belongs to one connection, so it is made
//! again after a reconnect, and only for the file on screen.
//!
//! The daemon sends document events only to an event subscription on the
//! connection that opened the document. One subscription ([`feed`]) serves every
//! open file view and lives only while a file tab is open; views are made after
//! it is registered, so no event between `doc.open` and the subscription is lost.
//!
//! Wiki page tabs ([`wiki`]), the Inbox tab ([`inbox`]), and browser tabs
//! ([`browser`]) share the tab list but not the subscription.

mod browser;
mod closing;
mod feed;
mod inbox;
mod wiki;

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::Duration;

use gpui::{
    AnyElement, App, Context, Entity, IntoElement, Subscription, Window, div, prelude::*, rgb,
};
use krill_client::watch::Phase;
use krill_editor::lsp::diagnostics::Diagnostic;
use krill_protocol::api::Empty;
use krill_protocol::layout::Layout;
use krill_protocol::lsp::{LSP_REPLY, LspReplyError, LspReplyParams};

use super::Workspace;
use crate::browser::is_tab as is_browser;
use crate::file_tabs::{self, CloseConfirm, FileTabs};
use crate::file_view::{FileView, FileViewEvent, Jump};
use crate::inbox::is_tab as is_inbox;
use crate::tab_row::{TabItem, TabKind};
use crate::text;
use crate::theme;
use crate::wiki::PageRef;

/// How long answering a language server request may take.
const REPLY_TIMEOUT: Duration = Duration::from_secs(10);

/// Open file tabs and the views made for them.
#[derive(Default)]
pub(super) struct OpenFiles {
    tabs: FileTabs,
    /// Views by path, with the connection generation they opened their document on
    /// and the subscription that redraws the tab row when unsaved changes come or go.
    views: HashMap<String, (u64, Entity<FileView>, Subscription)>,
    /// The document event subscription while any file tab is open.
    feed: Option<feed::DocFeed>,
    /// A close waiting on the user's choice about unsaved files.
    confirm: Option<CloseConfirm>,
    /// A place to show in a file once its view exists: the path and where in it.
    jump: Option<(String, Jump)>,
    /// Languages whose server is not installed on this machine, with how to install one.
    pub(super) missing_servers: BTreeMap<String, String>,
    /// Wiki page tabs by tab id, with their views.
    wiki: HashMap<String, wiki::WikiTab>,
    /// The Inbox view and the open-item count.
    pub(super) inbox: inbox::InboxState,
    /// Browser tabs and their web views.
    browser: browser::BrowserTabs,
}

pub(super) use browser::is_open_key as is_browser_key;
pub(super) use inbox::listen_inbox;

/// Whether tab id `id` is kept by this client alone rather than a daemon document.
fn client_tab(id: &str) -> bool {
    PageRef::is_key(id) || is_inbox(id) || is_browser(id)
}

impl OpenFiles {
    /// Forgets the spaces no longer in `layout`; dropping their views closes the documents.
    pub(super) fn reconcile(&mut self, layout: &Layout) {
        let gone = self
            .tabs
            .retain_spaces(|id| layout.spaces.iter().any(|space| space.id == id));
        for path in gone {
            if is_inbox(&path) {
                self.inbox.close();
            }
            let _closed = self.views.remove(&path);
            let _page = self.wiki.remove(&path);
            self.browser.remove(&path);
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

    /// Opens `path` like [`Self::open_file`] and shows `jump` in it once it is loaded.
    pub(super) fn open_file_at(
        &mut self,
        path: &str,
        jump: Jump,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.files.jump = Some((path.to_owned(), jump));
        self.open_file(path, window, cx);
        self.deliver_jump(cx);
    }

    /// Hands the waiting jump to the shown file's view once that view exists.
    fn deliver_jump(&mut self, cx: &mut Context<'_, Self>) {
        let Some((path, _)) = &self.files.jump else {
            return;
        };
        if self.shown_file() != Some(path.as_str()) {
            // The user went elsewhere before the file opened.
            self.files.jump = None;
            return;
        }
        let Some(view) = self.shown_file_view() else {
            return;
        };
        if let Some((_, jump)) = self.files.jump.take() {
            view.update(cx, |view, cx| view.jump(jump, cx));
        }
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
    ///
    /// Unsaved changes made here are asked about first, in a line above the editor.
    pub(super) fn close_file(
        &mut self,
        path: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(space) = self.view.space.clone() else {
            return;
        };
        if self.files.tabs.is_last(&space, path) && self.file_needs_confirm(path, cx) {
            let target = file_tabs::CloseTarget::Tab {
                space: space.clone(),
                path: path.to_owned(),
            };
            self.files.confirm = CloseConfirm::new(target, vec![path.to_owned()]);
            // The question sits above the file it is about.
            let _shown = self.files.tabs.select(&space, path);
            self.show_selection(window, cx);
            return;
        }
        self.close_file_now(&space, path, window, cx);
    }

    /// Closes the tab of `path` in `space` without asking.
    fn close_file_now(
        &mut self,
        space: &str,
        path: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        if self.files.tabs.close(space, path) {
            if is_inbox(path) {
                self.files.inbox.close();
            }
            let _closed = self.files.views.remove(path);
            let _page = self.files.wiki.remove(path);
            self.files.browser.remove(path);
        }
        self.show_selection(window, cx);
    }

    /// Whether the view of `path` holds changes made here that are not saved.
    fn file_needs_confirm(&self, path: &str, cx: &App) -> bool {
        self.files
            .views
            .get(path)
            .is_some_and(|(_, view, _)| view.read(cx).needs_close_confirm())
    }

    /// Keeps a view of the shown file on the live connection and drops views of old ones.
    ///
    /// The document event subscription is opened first; views wait until it is ready.
    pub(super) fn sync_files(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        // Browser tabs need no connection.
        self.sync_browser(window, cx);
        let generation = self.generation;
        if self.phase != Phase::Live {
            return;
        }
        // Documents opened on an earlier connection were closed when it ended.
        self.files
            .views
            .retain(|_, (opened, _, _)| *opened == generation);
        self.drop_stale_wiki();
        self.drop_stale_inbox();
        self.settle_loose_inbox();
        let shown = self.shown_file().map(str::to_owned);
        if let Some(key) = shown.as_deref().filter(|id| PageRef::is_key(id)) {
            self.sync_wiki(key, window, cx);
        }
        if shown.as_deref().is_some_and(is_inbox) || self.loose_inbox() {
            self.sync_inbox(cx);
        }
        if !self.files.tabs.any(|id| !client_tab(id)) {
            // Wiki pages and the Inbox need no document events.
            self.files.feed = None;
            return;
        }
        if !self.feed_ready(window, cx) {
            return;
        }
        let Some(path) = shown.filter(|id| !client_tab(id)) else {
            return;
        };
        if !self.files.views.contains_key(&path) {
            let Some(client) = self.client() else {
                return;
            };
            let view = cx.new(|cx| FileView::new(Arc::clone(&client), path.clone(), cx));
            let events = cx.subscribe_in(&view, window, Self::file_view_event);
            let _previous = self.files.views.insert(path, (generation, view, events));
        }
        self.deliver_jump(cx);
    }

    fn file_view_event(
        &mut self,
        view: &Entity<FileView>,
        event: &FileViewEvent,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        match event {
            FileViewEvent::DirtyChanged => cx.notify(),
            FileViewEvent::CloseReady => {
                let path = view.read(cx).path().to_owned();
                self.file_closed(&path, window, cx);
            }
            FileViewEvent::CloseStopped => self.stop_closing(cx),
            FileViewEvent::Canonical { from, to, jump } => {
                self.adopt_canonical(from, to, *jump, window, cx);
            }
            FileViewEvent::Open { path, jump } => {
                let (path, jump) = (path.clone(), *jump);
                self.open_file_at(&path, jump, window, cx);
            }
            FileViewEvent::LspMissing { lang, install } => {
                let _previous = self
                    .files
                    .missing_servers
                    .insert(lang.clone(), install.clone());
            }
            FileViewEvent::Renamed { from, to } => {
                if self.files.tabs.rename(from, to)
                    && let Some(entry) = self.files.views.remove(from)
                {
                    let _previous = self.files.views.insert(to.clone(), entry);
                }
                cx.notify();
            }
        }
    }

    /// Keys the tabs and view of `from` by the daemon's path `to` of the same document.
    ///
    /// When `to` already has a view, the view of `from` is dropped without closing
    /// the shared document and the kept view shows `jump`.
    fn adopt_canonical(
        &mut self,
        from: &str,
        to: &str,
        jump: Option<Jump>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let _merged = self.files.tabs.adopt(from, to);
        if let Some(entry) = self.files.views.remove(from) {
            if self.files.views.contains_key(to) {
                entry.1.read(cx).keep_document_open();
            } else {
                entry.1.update(cx, |view, _| view.set_path(to));
                let _previous = self.files.views.insert(to.to_owned(), entry);
            }
        }
        if let Some(jump) = jump
            && let Some((_, view, _)) = self.files.views.get(to)
        {
            view.update(cx, |view, cx| view.jump(jump, cx));
        }
        self.show_selection(window, cx);
    }

    /// Hands a document event to the view of its path, if one is open.
    fn route_doc_event(&self, path: &str, event: crate::file_view::DocEvent, cx: &mut App) {
        let view = self
            .files
            .views
            .values()
            .find(|(_, view, _)| view.read(cx).has_path(path))
            .map(|(_, view, _)| view.clone());
        if let Some(view) = view {
            view.update(cx, |view, cx| view.doc_event(event, cx));
        }
    }

    /// Hands published diagnostics to the view of their path, if one is open.
    ///
    /// A view still opening misses them; the daemon sends the latest again when
    /// a connection opens the document, which reaches the view once it is open.
    fn route_diagnostics(&self, path: &str, items: Vec<Diagnostic>, cx: &mut App) {
        let view = self
            .files
            .views
            .values()
            .find(|(_, view, _)| view.read(cx).has_path(path))
            .map(|(_, view, _)| view.clone());
        if let Some(view) = view {
            view.update(cx, |view, cx| view.diagnostics(items, cx));
        }
    }

    /// Answers a language server request routed to this connection.
    ///
    /// The editor makes no workspace edits yet, so an edit the server asks for
    /// (`workspace/applyEdit`) is refused rather than left to time out.
    fn answer_server(&self, token: String, method: &str, cx: &App) {
        let Some(client) = self.client() else {
            return;
        };
        let refused = method == "workspace/applyEdit";
        let params = LspReplyParams {
            token,
            result: refused.then(|| {
                serde_json::json!({"applied": false, "failureReason": "not supported by this client"})
            }),
            error: (!refused).then(|| LspReplyError {
                code: -32601,
                message: "method not found".to_owned(),
            }),
        };
        cx.background_executor()
            .spawn(async move {
                drop(client.call_with_timeout::<_, Empty>(LSP_REPLY, &params, REPLY_TIMEOUT));
            })
            .detach();
    }

    /// Asks every view to read its document again, after events may have been missed.
    fn resync_files(&self, cx: &mut App) {
        for (_, view, _) in self.files.views.values() {
            view.update(cx, FileView::resync);
        }
    }

    /// The editor of the file tab on screen, once it is made on the live connection.
    pub(super) fn shown_file_view(&self) -> Option<Entity<FileView>> {
        let path = self.shown_file()?;
        self.files
            .views
            .get(path)
            .filter(|(generation, _, _)| *generation == self.generation)
            .map(|(_, view, _)| view.clone())
    }

    /// Builds the drawing state of the selected space's file tabs; unsaved files get a dot.
    pub(super) fn file_tab_items(&self, cx: &App) -> Vec<TabItem> {
        let Some(space) = self.view.space.as_deref() else {
            return Vec::new();
        };
        let shown = self.files.tabs.shown(space);
        self.files
            .tabs
            .paths(space)
            .iter()
            .map(|path| {
                let selected = shown == Some(path.as_str());
                if PageRef::is_key(path) {
                    return self.wiki_tab_item(path, selected);
                }
                if is_inbox(path) {
                    return self.inbox_tab_item(selected);
                }
                if is_browser(path) {
                    return self.browser_tab_item(path, selected, cx);
                }
                TabItem {
                    id: path.clone(),
                    title: file_tabs::title(path).to_owned(),
                    dot: self
                        .files
                        .views
                        .get(path)
                        .filter(|(_, view, _)| view.read(cx).is_dirty())
                        .map(|_| theme::TEXT2),
                    kind: TabKind::File,
                    selected,
                }
            })
            .collect()
    }

    /// Draws the shown file, or `None` when a daemon tab is on screen.
    pub(super) fn render_file(&self) -> Option<AnyElement> {
        let Some(shown) = self.shown_file() else {
            return self.render_loose_inbox();
        };
        if is_browser(shown) {
            return Some(
                self.browser_view(shown)
                    .map_or_else(|| div().into_any_element(), IntoElement::into_any_element),
            );
        }
        if PageRef::is_key(shown)
            && let Some(view) = self.wiki_view(shown)
        {
            return Some(view.into_any_element());
        }
        if is_inbox(shown)
            && let Some(view) = self.inbox_view()
        {
            return Some(view.into_any_element());
        }
        if let Some(view) = self.shown_file_view() {
            return Some(view.into_any_element());
        }
        let notice = if self.phase == Phase::Live && is_inbox(shown) {
            text::inbox::LOADING.get()
        } else if self.phase == Phase::Live {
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

    /// Draws the Inbox that fills the middle while no space is selected.
    fn render_loose_inbox(&self) -> Option<AnyElement> {
        if !self.loose_inbox() {
            return None;
        }
        if let Some(view) = self.inbox_view() {
            return Some(view.into_any_element());
        }
        let notice = if self.phase == Phase::Live {
            text::inbox::LOADING.get()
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
