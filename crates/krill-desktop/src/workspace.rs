//! Root view: sidebar, the visible tab's split panes and connection state.

mod commands;
mod files;
mod language;
mod machines;
mod navigate;
mod new_space;
mod notify;
mod overlay;
mod right;
mod servers;
mod settings;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;

use futures::StreamExt;
use futures::channel::mpsc::UnboundedReceiver;
use gpui::{
    AnyElement, App, AsyncWindowContext, Context, DragMoveEvent, EmptyView, Entity, FocusHandle,
    Focusable, IntoElement, KeyDownEvent, Render, Subscription, WeakEntity, Window, div,
    prelude::*, px, rgb,
};
use krill_client::Client;
use krill_client::layout::PanePath;
use krill_client::layout::edit::{pane_at, pane_path, panes, set_ratio};
use krill_client::layout::save::{self, SaveError};
use krill_client::watch::{Phase, TrackedTerm, WatchSnapshot};
use krill_protocol::api::TermId;
use krill_protocol::git::{GIT_STATUS, GitStatus, GitStatusParams};
use krill_protocol::layout::{Layout, Space};

use crate::actions::{self, TerminalQueue};
use crate::banner::Banner;
use crate::branch::Branches;
use crate::chat_view::ChatView;
use crate::daemon::DesktopError;
use crate::machine::{self, Machine};
use crate::meter::Meter;
use crate::model::{self, View};
use crate::pane::{self, Buttons, Pane, PaneAction};
use crate::sheet::{self, RatioOverride, Sheet};
use crate::sidebar;
use crate::status_bar;
use crate::tab_row::{self, ChromeAction, TabItem};
use crate::terminal_view::{self, Attachment, TerminalView};
use crate::text;
use crate::text_field::{FieldEvent, TextField};
use crate::theme;
use crate::toasts::{BlockWatch, Toasts};
use crate::top_bar;

/// A tab title being edited in place.
struct Rename {
    tab: String,
    field: Entity<TextField>,
    /// Field events and focus loss; dropping them ends the rename quietly.
    _subscriptions: [Subscription; 2],
}

/// The desktop window's content.
///
/// State arrives as [`WatchSnapshot`]s from a [`Machine`]; every daemon call
/// runs on the background executor so the UI thread never blocks on it.
/// Only the terminals of the panes on screen stay attached.
pub struct Workspace {
    machine: Option<Machine>,
    phase: Phase,
    generation: u64,
    connection_error: Option<String>,
    terms: Vec<TrackedTerm>,
    layout: Option<Layout>,
    view: View,
    /// Attached terminals of the visible panes; dropping one detaches it.
    views: HashMap<TermId, Entity<TerminalView>>,
    /// Conversations of the visible agent panes shown as Chat.
    chats: HashMap<TermId, Entity<ChatView>>,
    /// Agent terminals the user switched to their raw terminal.
    raw: HashSet<TermId>,
    /// Terminals whose attach runs in the background.
    pending: HashSet<TermId>,
    /// Attach failures of this connection; they are not retried until it changes.
    attach_errors: HashMap<TermId, String>,
    hovered: Option<PanePath>,
    menu: Option<PanePath>,
    ratio: Option<RatioOverride>,
    sheet_size: Option<(f32, f32)>,
    home: Option<PathBuf>,
    /// Result of the last user operation; background work such as attaching leaves it alone.
    banner: Banner,
    /// Terminal actions, run one at a time, with the one kept for the next reconnect.
    queue: TerminalQueue,
    new_space: Option<new_space::NewSpace>,
    branches: Branches,
    rename: Option<Rename>,
    /// Left edge and width of each tab, reported while a tab is dragged.
    tab_spans: HashMap<String, (f32, f32)>,
    /// Pointer x of the tab drag over the tab strip.
    tab_pointer: Option<f32>,
    sidebar: navigate::SidebarView,
    picker: Option<overlay::OpenPicker>,
    /// Keys of recently run palette commands, newest first.
    recent: Vec<String>,
    toasts: Toasts,
    blocks: BlockWatch,
    /// Focus of the window root, so app shortcuts work while no terminal has focus.
    focus: FocusHandle,
    fleet: machines::Fleet,
    settings: Option<settings::Settings>,
    /// Language the user picked; resolved and applied at startup.
    language: text::Choice,
    /// Whether a phone size reclaim or restore request runs.
    size_busy: bool,
    right: right::RightPanel,
    /// Status bar meters of the current connection.
    meter: Option<(u64, Entity<Meter>)>,
    /// File tabs of each space and their viewers.
    files: files::OpenFiles,
}

/// Payload of a sidebar edge drag.
struct SidebarDrag;

impl Workspace {
    /// Starts watching the daemon; live snapshots draw the shared layout.
    pub fn new(window: &mut Window, cx: &mut Context<'_, Self>) -> Self {
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(PathBuf::from);
        let mut workspace = Self {
            machine: None,
            phase: Phase::Connecting,
            generation: 0,
            connection_error: None,
            terms: Vec::new(),
            layout: None,
            view: View::default(),
            views: HashMap::new(),
            chats: HashMap::new(),
            raw: HashSet::new(),
            pending: HashSet::new(),
            attach_errors: HashMap::new(),
            hovered: None,
            menu: None,
            ratio: None,
            sheet_size: None,
            home,
            banner: Banner::default(),
            queue: TerminalQueue::default(),
            new_space: None,
            branches: Branches::default(),
            rename: None,
            tab_spans: HashMap::new(),
            tab_pointer: None,
            sidebar: navigate::SidebarView::default(),
            picker: None,
            recent: Vec::new(),
            toasts: Toasts::default(),
            blocks: BlockWatch::default(),
            focus: cx.focus_handle(),
            fleet: machines::Fleet::load(),
            settings: None,
            language: language::apply_saved(),
            size_busy: false,
            right: right::RightPanel::default(),
            meter: None,
            files: files::OpenFiles::default(),
        };
        workspace.focus.focus(window, cx);
        // Files with unsaved changes are asked about inside the window before it closes.
        let this = cx.entity().downgrade();
        window.on_window_should_close(cx, move |_, cx| {
            this.update(cx, Self::window_should_close).unwrap_or(true)
        });
        if workspace.fleet.active.is_some() {
            workspace.start_machine(window, cx);
        } else {
            workspace.open_pairing(window, cx);
        }
        workspace
    }

    fn start_machine(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        match self.fleet.connector().and_then(Machine::start) {
            Ok(mut started) => {
                if let Some(updates) = started.take_updates() {
                    listen(updates, self.fleet.epoch, window, cx);
                }
                if let Some(signals) = started.take_signals() {
                    files::listen_inbox(signals, self.fleet.epoch, window, cx);
                }
                self.machine = Some(started);
                let _: bool = self.banner.now(None);
            }
            Err(error) => {
                let _: bool = self.banner.now(Some(error.to_string()));
            }
        }
        cx.notify();
    }

    /// Retries the connection now, or starts the watch again if it never started.
    fn reconnect(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        match &self.machine {
            Some(machine) => machine.reconnect(),
            None => self.start_machine(window, cx),
        }
    }

    fn client(&self) -> Option<Arc<Client>> {
        self.machine.as_ref().and_then(Machine::client)
    }

    fn apply(
        &mut self,
        mut snapshot: WatchSnapshot,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        // Each machine counts generations from the start, so the epoch keeps them apart.
        snapshot.generation = (self.fleet.epoch << 32) | (snapshot.generation & 0xffff_ffff);
        // A new generation is a new connection, so streams attached over the old one are dead.
        if snapshot.phase != Phase::Live || snapshot.generation != self.generation {
            self.views.clear();
            self.chats.clear();
            self.pending.clear();
            self.attach_errors.clear();
        }
        let generation_changed = snapshot.generation != self.generation;
        // Branches may have moved while the connection was down.
        if generation_changed || (snapshot.phase == Phase::Live && self.phase != Phase::Live) {
            self.branches.clear();
        }
        let layout = machine::parse_layout(&snapshot);
        self.generation = snapshot.generation;
        self.phase = snapshot.phase;
        self.queue.observe(snapshot.phase);
        self.connection_error = snapshot.last_error;
        self.terms = snapshot.terms;
        if self.phase == Phase::Live {
            self.notify_blocks(cx);
            if self
                .settings
                .as_ref()
                .is_some_and(settings::Settings::wants_policy)
            {
                self.load_policy(window, cx);
            }
        }
        let focus = self.view.focus.clone();
        if let Some(layout) = layout {
            self.set_layout(layout, generation_changed);
        }
        self.drop_stale_rename();
        self.sync_views(window, cx);
        self.sync_files(window, cx);
        self.sync_inbox_count(cx);
        self.sync_panel(window, cx);
        self.sync_meter(cx);
        self.load_branch(cx);
        self.load_catalog(window, cx);
        if self.view.focus != focus {
            self.focus_terminal(window, cx);
        }
        self.run_retry(window, cx);
        cx.notify();
    }

    /// Adopts `layout` unless it is older than the one shown on the same connection.
    ///
    /// A layout this client saved can arrive before the snapshot that still carries the
    /// previous revision; the older snapshot must not undo it.
    fn set_layout(&mut self, layout: Layout, new_connection: bool) {
        let stale = !new_connection
            && self
                .layout
                .as_ref()
                .is_some_and(|current| current.rev > layout.rev);
        if stale {
            return;
        }
        self.view.reconcile(&layout);
        self.ensure_focus(&layout);
        self.files.reconcile(&layout);
        self.layout = Some(layout);
    }

    /// Focuses the zoomed pane, else the first pane, when nothing has focus.
    fn ensure_focus(&mut self, layout: &Layout) {
        if self.view.focus.is_none() {
            self.view.focus = self.view.zoom.clone().or_else(|| {
                self.visible_panes(layout)
                    .into_iter()
                    .next()
                    .map(|(path, _)| path)
            });
        }
    }

    /// Re-checks the view against the current layout after a local selection.
    fn refresh_view(&mut self) {
        if let Some(layout) = self.layout.take() {
            self.view.reconcile(&layout);
            self.ensure_focus(&layout);
            self.layout = Some(layout);
        }
    }

    fn selected_space(&self) -> Option<&Space> {
        let id = self.view.space.as_deref()?;
        self.layout
            .as_ref()?
            .spaces
            .iter()
            .find(|space| space.id == id)
    }

    /// Draws the bottom bar with this connection's meters.
    fn render_status_bar(&self) -> impl IntoElement + use<> {
        let meter = self.meter.as_ref().map(|(_, meter)| meter.clone());
        status_bar::render(&self.terms, self.phase, meter)
    }

    /// Keeps the status bar meters for the live connection.
    fn sync_meter(&mut self, cx: &mut Context<'_, Self>) {
        let client = (self.phase == Phase::Live).then(|| self.client()).flatten();
        let Some(client) = client else {
            self.meter = None;
            return;
        };
        if self
            .meter
            .as_ref()
            .is_none_or(|(generation, _)| *generation != self.generation)
        {
            let meter = cx.new(|cx| Meter::new(client, cx));
            self.meter = Some((self.generation, meter));
        }
    }

    /// Asks the daemon for the selected space's branch the first time it is shown.
    fn load_branch(&mut self, cx: &mut Context<'_, Self>) {
        if self.phase != Phase::Live {
            return;
        }
        let Some(client) = self.client() else {
            return;
        };
        let space = self.view.space.as_deref().and_then(|id| {
            self.layout
                .as_ref()?
                .spaces
                .iter()
                .find(|space| space.id == id)
        });
        let Some(space) = space else {
            return;
        };
        let Some(path) = self.branches.wanted(&space.id, &space.path) else {
            return;
        };
        let space_id = space.id.clone();
        let generation = self.generation;
        let status = cx.background_executor().spawn(async move {
            client.call::<_, GitStatus>(GIT_STATUS, &GitStatusParams { path })
        });
        cx.spawn(async move |this, cx| {
            // A folder outside Git has no branch, so a failure just shows none.
            let branch = status.await.ok().and_then(|status| status.branch);
            drop(this.update(cx, |this, cx| {
                this.branch_loaded(&space_id, generation, branch, cx);
            }));
        })
        .detach();
    }

    /// Returns the panes drawn for the active tab: all of them, or only the zoomed one.
    ///
    /// None are drawn while a file tab covers the space, so their terminals detach.
    fn visible_panes(&self, layout: &Layout) -> Vec<(PanePath, Option<TermId>)> {
        if self.shown_file().is_some() {
            return Vec::new();
        }
        let Some(tab) = self.view.active_tab(layout) else {
            return Vec::new();
        };
        let mut shown = panes(&tab.root);
        if let Some(zoom) = &self.view.zoom {
            shown.retain(|(path, _)| path == zoom);
        }
        shown
    }

    fn info(&self, id: TermId) -> Option<&krill_protocol::api::TermInfo> {
        self.terms
            .iter()
            .find(|term| term.info.id == id)
            .map(|term| &term.info)
    }

    /// Whether terminal `id` belongs to an agent whose conversation can be read.
    fn has_chat(&self, id: TermId) -> bool {
        self.info(id).is_some_and(|info| {
            info.session
                .as_ref()
                .is_some_and(|session| session.transcript.is_some())
        })
    }

    /// Whether the pane of terminal `id` shows its agent's conversation.
    fn shows_chat(&self, id: TermId) -> bool {
        !self.raw.contains(&id) && self.has_chat(id)
    }

    /// Attaches the terminals now on screen, opens their conversations, and drops the rest.
    fn sync_views(&mut self, window: &Window, cx: &mut Context<'_, Self>) {
        let wanted: Vec<TermId> = if self.phase == Phase::Live {
            self.layout
                .as_ref()
                .map_or_else(Vec::new, |layout| self.visible_panes(layout))
                .into_iter()
                .filter_map(|(_, term)| term)
                .collect()
        } else {
            Vec::new()
        };
        let (chats, wanted): (Vec<TermId>, Vec<TermId>) =
            wanted.into_iter().partition(|id| self.shows_chat(*id));
        self.views.retain(|id, _| wanted.contains(id));
        self.chats.retain(|id, _| chats.contains(id));
        if let Some(client) = self.client() {
            let missing: Vec<TermId> = chats
                .into_iter()
                .filter(|id| !self.chats.contains_key(id))
                .collect();
            for id in missing {
                let client = Arc::clone(&client);
                let chat = cx.new(|cx| ChatView::new(client, id, cx));
                drop(self.chats.insert(id, chat));
            }
        }
        for (id, chat) in &self.chats {
            if let Some(info) = self.info(*id) {
                chat.update(cx, |chat, cx| chat.observe(info, cx));
            }
        }
        for id in wanted {
            let running = self
                .info(id)
                .is_some_and(|info| model::is_running(info.state));
            let known = self.views.contains_key(&id)
                || self.pending.contains(&id)
                || self.attach_errors.contains_key(&id);
            if running && !known {
                self.attach(id, window, cx);
            }
        }
    }

    fn is_visible(&self, id: TermId) -> bool {
        self.phase == Phase::Live
            && self.layout.as_ref().is_some_and(|layout| {
                self.visible_panes(layout)
                    .iter()
                    .any(|(_, term)| *term == Some(id))
            })
    }

    /// Attaches terminal `id` on the background executor.
    fn attach(&mut self, id: TermId, window: &Window, cx: &mut Context<'_, Self>) {
        let Some(client) = self.client() else {
            return;
        };
        let _ = self.pending.insert(id);
        let generation = self.generation;
        let attach = cx
            .background_executor()
            .spawn(async move { terminal_view::attach(&client, id) });
        cx.spawn_in(window, async move |this, cx| {
            let attached = attach.await;
            drop(this.update_in(cx, |this, window, cx| {
                this.attached(id, generation, attached, window, cx);
            }));
        })
        .detach();
    }

    fn attached(
        &mut self,
        id: TermId,
        generation: u64,
        attached: Result<Attachment, DesktopError>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        // A new connection cleared `pending` and may already attach `id` again.
        if self.generation != generation || !self.pending.remove(&id) {
            return;
        }
        // The pane was hidden or switched to Chat while attaching; dropping detaches it.
        if !self.is_visible(id) || self.shows_chat(id) {
            return;
        }
        match attached {
            Ok(attachment) => {
                let view = cx.new(|cx| TerminalView::new(attachment, cx));
                drop(self.views.insert(id, view));
                if self.focused_term() == Some(id) {
                    self.focus_terminal(window, cx);
                }
            }
            Err(error) => {
                drop(self.attach_errors.insert(id, error.to_string()));
            }
        }
        cx.notify();
    }

    fn focused_term(&self) -> Option<TermId> {
        let tab = self.view.active_tab(self.layout.as_ref()?)?;
        pane_at(&tab.root, self.view.focus.as_ref()?).flatten()
    }

    /// Gives keyboard focus to the focused pane's terminal if it is attached, else the window root.
    fn focus_terminal(&self, window: &mut Window, cx: &mut Context<'_, Self>) {
        // A hidden terminal must not take the keys typed over a file tab.
        let focused = self.focused_term().filter(|_| self.shown_file().is_none());
        if let Some(file) = self.shown_file_view() {
            file.update(cx, |file, cx| file.focus(window, cx));
        } else if let Some(view) = focused.and_then(|id| self.views.get(&id)) {
            view.update(cx, |view, cx| view.focus(window, cx));
        } else if let Some(chat) = focused.and_then(|id| self.chats.get(&id)) {
            chat.update(cx, |chat, cx| chat.focus(window, cx));
        } else {
            self.focus.focus(window, cx);
        }
        self.panel_target(cx);
    }

    fn show_error(&mut self, message: String, cx: &mut Context<'_, Self>) {
        if self.banner.now(Some(message)) {
            cx.notify();
        }
    }

    /// Shows the tab holding terminal `id` and focuses its pane.
    pub fn select(&mut self, id: TermId, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(layout) = self.layout.as_ref() else {
            return;
        };
        let found = layout.spaces.iter().find_map(|space| {
            space.tabs.iter().find_map(|tab| {
                pane_path(&tab.root, id).map(|path| (space.id.clone(), tab.id.clone(), path))
            })
        });
        let Some((space, tab, path)) = found else {
            self.show_error(text::workspace::TERMINAL_NOT_IN_TAB.get().to_owned(), cx);
            return;
        };
        self.show_daemon_tab(&space);
        self.view.select_tab(&space, &tab);
        self.refresh_view();
        self.view.focus_pane(path);
        let _: bool = self.banner.dismiss();
        self.sync_views(window, cx);
        self.focus_terminal(window, cx);
        cx.notify();
    }

    /// Handles a pane button or pointer press.
    pub fn pane_action(
        &mut self,
        action: PaneAction,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        match action {
            PaneAction::Focus(path) => {
                if self.view.focus.as_ref() != Some(&path) {
                    self.view.focus_pane(path);
                    cx.notify();
                }
                self.focus_terminal(window, cx);
            }
            PaneAction::Zoom(path) => {
                self.view.toggle_zoom(path);
                self.sync_views(window, cx);
                self.focus_terminal(window, cx);
                cx.notify();
            }
            PaneAction::Split(path, dir) => self.split(path, dir, window, cx),
            PaneAction::Reclaim(id) => self.reclaim_size(id, window, cx),
            PaneAction::RestoreAll => self.restore_all_sizes(window, cx),
            PaneAction::ToggleChat(id) => {
                if !self.raw.remove(&id) {
                    let _: bool = self.raw.insert(id);
                }
                self.sync_views(window, cx);
                self.focus_terminal(window, cx);
                cx.notify();
            }
            PaneAction::Close(path) => {
                let tab = self
                    .layout
                    .as_ref()
                    .and_then(|layout| self.view.active_tab(layout))
                    .map(|tab| tab.id.clone());
                if let Some(tab) = tab {
                    self.confirm_close(tab, Some(path), window, cx);
                }
            }
        }
    }

    fn branch_loaded(
        &mut self,
        space_id: &str,
        generation: u64,
        branch: Option<String>,
        cx: &mut Context<'_, Self>,
    ) {
        if self.generation == generation {
            self.branches.set(space_id, branch);
            cx.notify();
        }
    }

    /// Handles a request from the space list or the tab row.
    pub fn chrome_action(
        &mut self,
        action: ChromeAction,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        match action {
            ChromeAction::SelectSpace(id) => {
                self.view.select_space(&id);
                self.show_selection(window, cx);
            }
            ChromeAction::SelectTab(id) => {
                let Some(space) = self.view.space.clone() else {
                    return;
                };
                self.show_daemon_tab(&space);
                self.view.select_tab(&space, &id);
                self.show_selection(window, cx);
            }
            ChromeAction::NewSpace => self.open_new_space(window, cx),
            ChromeAction::NewTab => self.new_tab(window, cx),
            ChromeAction::NewBrowser => self.open_browser(None, window, cx),
            ChromeAction::CloseTab(id) => self.confirm_close(id, None, window, cx),
            ChromeAction::RenameTab(id, title) => self.rename(&id, &title, window, cx),
            ChromeAction::MoveTab(id, to) => self.move_tab(&id, to, window, cx),
            ChromeAction::SelectFile(path) => self.select_file(&path, window, cx),
            ChromeAction::CloseFile(path) => self.close_file(&path, window, cx),
        }
    }

    /// Shows the space and tab just selected on this client.
    fn show_selection(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.refresh_view();
        self.drop_stale_rename();
        let _: bool = self.banner.dismiss();
        self.sync_views(window, cx);
        self.sync_files(window, cx);
        self.load_branch(cx);
        self.focus_terminal(window, cx);
        cx.notify();
    }

    /// Selects a tab on a single click and starts renaming it on a double click.
    pub(crate) fn tab_clicked(
        &mut self,
        id: &str,
        clicks: usize,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        if self.rename.as_ref().is_some_and(|rename| rename.tab == id) {
            return;
        }
        if clicks >= 2 {
            self.start_rename(id, window, cx);
        } else {
            self.chrome_action(ChromeAction::SelectTab(id.to_owned()), window, cx);
        }
    }

    /// Opens a field in place of the tab's title.
    fn start_rename(&mut self, id: &str, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.rename.as_ref().is_some_and(|rename| rename.tab == id) {
            return;
        }
        let Some(tab) = self
            .selected_space()
            .and_then(|space| space.tabs.iter().find(|tab| tab.id == id))
        else {
            return;
        };
        // A tab without its own title opens empty, so Enter does not pin the derived name.
        let own = tab.title.as_deref().unwrap_or_default();
        let hint = model::tab_title(tab, &self.terms);
        let field = cx.new(|cx| TextField::new(own, cx).with_placeholder(hint));
        let events =
            cx.subscribe_in(
                &field,
                window,
                |this, _, event: &FieldEvent, window, cx| match event {
                    FieldEvent::Submit(text) => this.end_rename(Some(text.clone()), window, cx),
                    FieldEvent::Cancel => this.end_rename(None, window, cx),
                },
            );
        let blur = cx.on_blur(&field.focus_handle(cx), window, |this, window, cx| {
            this.end_rename(None, window, cx);
        });
        field.update(cx, |field, cx| field.focus(window, cx));
        self.rename = Some(Rename {
            tab: id.to_owned(),
            field,
            _subscriptions: [events, blur],
        });
        cx.notify();
    }

    /// Closes the rename field, sending the new title when one was submitted.
    fn end_rename(
        &mut self,
        title: Option<String>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(rename) = self.rename.take() else {
            return;
        };
        if let Some(title) = title {
            self.chrome_action(ChromeAction::RenameTab(rename.tab, title), window, cx);
        }
        self.focus_terminal(window, cx);
        cx.notify();
    }

    /// Ends a rename whose tab is no longer in the selected space.
    fn drop_stale_rename(&mut self) {
        let shown = self.rename.as_ref().is_some_and(|rename| {
            self.selected_space()
                .is_some_and(|space| space.tabs.iter().any(|tab| tab.id == rename.tab))
        });
        if !shown {
            self.rename = None;
        }
    }

    /// Records where tab `id` is drawn while a tab is dragged.
    pub(crate) fn track_tab(&mut self, id: &str, left: f32, width: f32) {
        if let Some(span) = self.tab_spans.get_mut(id) {
            *span = (left, width);
        } else {
            let _: Option<(f32, f32)> = self.tab_spans.insert(id.to_owned(), (left, width));
        }
    }

    /// Records the pointer x of a tab drag over the tab strip.
    pub(crate) fn track_tab_pointer(&mut self, x: f32) {
        self.tab_pointer = Some(x);
    }

    /// Moves the dragged tab `id` to the slot under the pointer.
    pub(crate) fn drop_tab(&mut self, id: &str, window: &mut Window, cx: &mut Context<'_, Self>) {
        let pointer = self.tab_pointer.take();
        let spans = std::mem::take(&mut self.tab_spans);
        let target = pointer.and_then(|pointer| {
            let tabs = &self.selected_space()?.tabs;
            let from = tabs.iter().position(|tab| tab.id == id)?;
            let measured: Option<Vec<(f32, f32)>> =
                tabs.iter().map(|tab| spans.get(&tab.id).copied()).collect();
            let measured = measured?;
            let origin = measured.first().map_or(0.0, |(left, _)| *left);
            let widths: Vec<f32> = measured.iter().map(|(_, width)| *width).collect();
            let slot = tab_row::drop_index(pointer - origin, &widths);
            Some((from, tab_row::move_target(from, slot)))
        });
        if let Some((_, to)) = target.filter(|(from, to)| from != to) {
            self.chrome_action(ChromeAction::MoveTab(id.to_owned(), to), window, cx);
        }
    }

    /// Builds the drawing state of the selected space's tabs: daemon tabs, then file tabs.
    fn tab_items(&self, cx: &App) -> Option<Vec<TabItem>> {
        let space = self.selected_space()?;
        let active = self
            .layout
            .as_ref()
            .and_then(|layout| self.view.active_tab(layout))
            .map(|tab| tab.id.as_str())
            .filter(|_| self.shown_file().is_none());
        let mut items: Vec<TabItem> = space
            .tabs
            .iter()
            .map(|tab| TabItem::new(tab, &self.terms, active == Some(tab.id.as_str())))
            .collect();
        items.extend(self.file_tab_items(cx));
        Some(items)
    }

    pub(crate) fn hover_pane(
        &mut self,
        path: &PanePath,
        hovered: bool,
        cx: &mut Context<'_, Self>,
    ) {
        let next = if hovered {
            Some(path.clone())
        } else if self.hovered.as_ref() == Some(path) {
            None
        } else {
            return;
        };
        if self.hovered != next {
            self.hovered = next;
            cx.notify();
        }
    }

    pub(crate) fn toggle_pane_menu(&mut self, path: &PanePath, cx: &mut Context<'_, Self>) {
        self.menu = if self.menu.as_ref() == Some(path) {
            None
        } else {
            Some(path.clone())
        };
        cx.notify();
    }

    pub(crate) fn close_pane_menu(&mut self, cx: &mut Context<'_, Self>) {
        if self.menu.take().is_some() {
            cx.notify();
        }
    }

    pub(crate) fn measure_sheet(&mut self, size: (f32, f32), cx: &mut Context<'_, Self>) {
        if self.sheet_size != Some(size) {
            self.sheet_size = Some(size);
            cx.notify();
        }
    }

    /// Shows `ratio` for the split at `path` while its divider is dragged.
    pub(crate) fn drag_divider(
        &mut self,
        tab: &str,
        path: &PanePath,
        ratio: f32,
        cx: &mut Context<'_, Self>,
    ) {
        let next = RatioOverride {
            tab: tab.to_owned(),
            path: path.clone(),
            ratio,
            saving: false,
        };
        if self.ratio.as_ref() != Some(&next) {
            self.ratio = Some(next);
            cx.notify();
        }
    }

    /// Saves the dragged ratio once the pointer is released.
    pub(crate) fn finish_drag(&mut self, window: &Window, cx: &mut Context<'_, Self>) {
        let Some(dragged) = self.ratio.as_mut().filter(|ratio| !ratio.saving) else {
            return;
        };
        dragged.saving = true;
        let saving = dragged.clone();
        let (Some(client), Some(base)) = (self.client(), self.layout.clone()) else {
            self.ratio = None;
            cx.notify();
            return;
        };
        let (tab, path, ratio) = (saving.tab.clone(), saving.path.clone(), saving.ratio);
        let op = self.banner.begin();
        let save = cx
            .background_executor()
            .spawn(async move { save::apply(&client, &base, &set_ratio(&tab, path, ratio)) });
        cx.spawn_in(window, async move |this, cx| {
            let saved = save.await;
            drop(this.update_in(cx, |this, window, cx| {
                this.ratio_saved(op, &saving, saved, window, cx);
            }));
        })
        .detach();
    }

    fn ratio_saved(
        &mut self,
        op: u64,
        saving: &RatioOverride,
        saved: Result<Layout, SaveError>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        // A newer drag keeps its own ratio on screen.
        if self.ratio.as_ref() == Some(saving) {
            self.ratio = None;
        }
        match saved {
            Ok(layout) => {
                self.adopt(layout);
                let _: bool = self.banner.finish(op, None);
                self.sync_views(window, cx);
            }
            Err(error) => {
                let _: bool = self.banner.finish(op, Some(actions::error_message(&error)));
            }
        }
        cx.notify();
    }

    pub(super) fn status(&self) -> Option<String> {
        let state = match self.phase {
            Phase::Live => return None,
            Phase::Connecting if self.machine.is_none() || self.fleet.active.is_none() => {
                return None;
            }
            Phase::Connecting => text::workspace::CONNECTING_TO_DAEMON.get(),
            Phase::Reconnecting => text::workspace::RECONNECTING_TO_DAEMON.get(),
        };
        Some(match &self.connection_error {
            Some(cause) => format!("{state} ({cause})"),
            None => state.to_owned(),
        })
    }

    /// Builds the drawing state of the pane at `path`.
    fn pane(&self, path: &PanePath, term: Option<TermId>, width: Option<f32>) -> Pane {
        let info = term.and_then(|id| self.info(id));
        let focused = self.view.focus.as_ref() == Some(path);
        let menu_open = self.menu.as_ref() == Some(path);
        let buttons = if !(focused || menu_open || self.hovered.as_ref() == Some(path)) {
            Buttons::Hidden
        } else if width.is_some_and(|width| width < pane::NARROW_WIDTH) {
            Buttons::Folded { open: menu_open }
        } else {
            Buttons::Inline
        };
        let notice = if self.phase == Phase::Live {
            term.and_then(|id| self.attach_errors.get(&id).cloned())
                .or_else(|| info.and_then(model::exit_text))
                .or_else(|| {
                    (term.is_some() && info.is_none())
                        .then(|| text::workspace::TERMINAL_NOT_FOUND.get().to_owned())
                })
        } else {
            Some(text::workspace::DISCONNECTED.get().to_owned())
        };
        Pane {
            path: path.clone(),
            // Panes are drawn only for the selected space, so its branch is theirs.
            title: pane::header_text(info, self.home.as_deref(), self.selected_branch()),
            dot: pane::status_color(info),
            focused,
            zoomed: self.view.zoom.as_ref() == Some(path),
            buttons,
            notice,
            size: if self.phase == Phase::Live {
                info.and_then(|info| pane::SizeStrip::of(info, self.size_busy))
            } else {
                None
            },
            mode: match term {
                Some(id) if self.shows_chat(id) => pane::Mode::Chat(id),
                Some(id) if self.has_chat(id) => pane::Mode::Raw(id),
                _ => pane::Mode::Terminal,
            },
            view: term.and_then(|id| self.views.get(&id).cloned()),
            chat: term.and_then(|id| self.chats.get(&id).cloned()),
        }
    }

    /// Draws what stands in for a tab: the connection state or a button to add one.
    fn render_empty(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let hint = |text: String| div().p_3().child(text).into_any_element();
        let Some(layout) = &self.layout else {
            return match mismatch(self.connection_error.as_deref()) {
                Some(error) => hint(text::workspace::daemon_version_mismatch(error)),
                None => hint(text::workspace::CONNECTING.get().to_owned()),
            };
        };
        let (id, label, action) = if layout.spaces.is_empty() {
            (
                "empty-new-space",
                text::workspace::NEW_SPACE.get(),
                ChromeAction::NewSpace,
            )
        } else if self.selected_space().is_some() {
            (
                "empty-new-tab",
                text::workspace::NEW_TAB.get(),
                ChromeAction::NewTab,
            )
        } else {
            return hint(String::new());
        };
        div()
            .p_3()
            .child(new_space::button(id, label).on_click(cx.listener(
                move |this, _, window, cx| {
                    this.chrome_action(action.clone(), window, cx);
                },
            )))
            .into_any_element()
    }

    fn selected_branch(&self) -> Option<&str> {
        self.branches.get(self.view.space.as_deref()?)
    }

    /// Draws the shown file or the active tab's panes, or a hint when there is no tab to show.
    fn render_tab(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        if let Some(file) = self.render_file() {
            return file;
        }
        let tab = self
            .layout
            .as_ref()
            .and_then(|layout| self.view.active_tab(layout));
        let Some(tab) = tab else {
            return self.render_empty(cx);
        };
        let ratio = self.ratio.as_ref();
        let build = |path: &PanePath, term: Option<TermId>, width: Option<f32>| {
            self.pane(path, term, width)
        };
        let sheet = Sheet {
            tab: &tab.id,
            ratio,
            pane: &build,
        };
        let zoomed = self
            .view
            .zoom
            .as_ref()
            .and_then(|path| pane_at(&tab.root, path).map(|term| (path, term)));
        sheet::render(&sheet, &tab.root, zoomed, self.sheet_size, cx)
    }
}

/// Returns the daemon's version complaint when the last connection failed on it.
fn mismatch(error: Option<&str>) -> Option<&str> {
    // The watch reports connection failures as text; a version mismatch reads like this.
    error.filter(|error| error.starts_with("protocol mismatch"))
}

/// Feeds snapshots to the workspace on the UI thread.
///
/// The loop ends by itself: dropping the workspace drops its [`Machine`],
/// whose watch then drops the sending side of the channel.
fn listen(
    updates: UnboundedReceiver<WatchSnapshot>,
    epoch: u64,
    window: &Window,
    cx: &mut Context<'_, Workspace>,
) {
    cx.spawn_in(window, async move |this, cx| {
        receive(this, updates, epoch, cx).await;
    })
    .detach();
}

/// Applies snapshots until the channel closes or the workspace is gone.
async fn receive(
    workspace: WeakEntity<Workspace>,
    mut updates: UnboundedReceiver<WatchSnapshot>,
    epoch: u64,
    cx: &mut AsyncWindowContext,
) {
    while let Some(mut snapshot) = updates.next().await {
        // Only the newest state matters, so a burst is applied once.
        while let Ok(newer) = updates.try_recv() {
            snapshot = newer;
        }
        // Snapshots still queued from a machine the user switched away from are dropped.
        let applied = workspace.update_in(cx, |workspace, window, cx| {
            let current = workspace.fleet.epoch == epoch;
            if current {
                workspace.apply(snapshot, window, cx);
            }
            current
        });
        if !matches!(applied, Ok(true)) {
            break;
        }
    }
}

impl Render for Workspace {
    fn render(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        self.cover_browsers(window, cx);
        let banners = self
            .status()
            .into_iter()
            .chain(self.banner.message().map(str::to_owned));
        let tab_row = self.tab_items(cx).map(|tabs| {
            let editing = self
                .rename
                .as_ref()
                .map(|rename| (rename.tab.as_str(), &rename.field));
            let toggle = self.panel_button(cx);
            tab_row::render(tabs, editing, toggle, cx)
        });
        let main = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .h_full()
            .children(tab_row)
            .children(self.render_new_space(cx))
            .children(banners.map(|text| div().px_3().py_2().bg(rgb(theme::RED_BG)).child(text)))
            .children(self.render_reconnect(cx))
            .children(self.render_close_confirm(cx))
            .child(self.render_tab(cx));
        let body = div()
            .flex()
            .flex_1()
            .min_h_0()
            .child(self.render_sidebar(window, cx))
            .child(main)
            .children(self.render_panel(window, cx));
        div()
            .track_focus(&self.focus)
            .relative()
            .flex()
            .flex_col()
            .size_full()
            .bg(rgb(theme::BG))
            .text_color(rgb(theme::TEXT))
            // A press on the app (a web page takes its own presses) brings the keys back.
            .capture_any_mouse_down(cx.listener(|this, _, _, cx| this.release_browser_focus(cx)))
            .capture_key_down(cx.listener(Self::app_key))
            .on_drag_move(
                cx.listener(|this, event: &DragMoveEvent<SidebarDrag>, _, cx| {
                    this.sidebar.width =
                        Some(sidebar::drag_width(f32::from(event.event.position.x)));
                    cx.notify();
                }),
            )
            .child(top_bar::render(&self.terms, cx))
            .child(body)
            .child(self.render_status_bar())
            .children(self.render_toasts(cx))
            .children(self.render_picker(cx))
            .children(self.render_fleet(cx))
            .children(self.render_settings(cx))
    }
}

impl Workspace {
    /// Runs the app shortcuts, before any view under the focus sees the key.
    fn app_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<'_, Self>) {
        if overlay::is_palette_key(event) {
            cx.stop_propagation();
            self.open_picker(overlay::PickerKind::Palette, window, cx);
        } else if overlay::is_quick_open_key(event)
            && (!cfg!(windows) || self.shown_file().is_some())
        {
            cx.stop_propagation();
            self.open_picker(overlay::PickerKind::Files, window, cx);
        } else if right::is_search_key(event) {
            cx.stop_propagation();
            self.find_in_project(window, cx);
        } else if overlay::is_settings_key(event) {
            cx.stop_propagation();
            self.open_settings(settings::Page::General, window, cx);
        } else if right::is_panel_key(event) {
            cx.stop_propagation();
            self.toggle_panel(window, cx);
        } else if files::is_browser_key(event) {
            cx.stop_propagation();
            self.open_browser(None, window, cx);
        } else if self.settings.is_some() && event.keystroke.key == "escape" {
            cx.stop_propagation();
            self.close_settings(window, cx);
        }
    }

    /// The button that retries the connection while it is down.
    fn render_reconnect(&self, cx: &mut Context<'_, Self>) -> Option<impl IntoElement + use<>> {
        (self.phase != Phase::Live).then(|| {
            div()
                .id("reconnect")
                .m_3()
                .px_3()
                .py_1()
                .self_start()
                .rounded_md()
                .bg(rgb(theme::LINE2))
                .cursor_pointer()
                .child(text::workspace::RECONNECT.get())
                .on_click(cx.listener(|this, _, window, cx| this.reconnect(window, cx)))
        })
    }

    /// Drops everything learned from the machine shown so far, before showing another.
    fn forget_machine_state(&mut self) {
        self.machine = None;
        self.size_busy = false;
        self.phase = Phase::Connecting;
        self.connection_error = None;
        self.terms.clear();
        self.layout = None;
        self.view = View::default();
        self.views.clear();
        self.chats.clear();
        self.raw.clear();
        self.pending.clear();
        self.attach_errors.clear();
        self.hovered = None;
        self.menu = None;
        self.ratio = None;
        self.banner = Banner::default();
        self.queue = TerminalQueue::default();
        self.new_space = None;
        self.branches = Branches::default();
        self.rename = None;
        self.tab_spans.clear();
        self.tab_pointer = None;
        self.sidebar.forget_machine();
        self.picker = None;
        self.recent.clear();
        self.toasts = Toasts::default();
        self.blocks = BlockWatch::default();
        self.right.forget_machine();
        self.meter = None;
        self.forget_files();
    }

    /// Draws the sidebar with its drag edge, or the rail when folded or the window is narrow.
    fn render_sidebar(&self, window: &Window, cx: &mut Context<'_, Self>) -> AnyElement {
        let state = self.sidebar_state();
        let narrow = f32::from(window.viewport_size().width) < sidebar::NARROW_WINDOW;
        if self.sidebar.folded || narrow {
            return sidebar::render_rail(&state, cx).into_any_element();
        }
        let width = self.sidebar.width.unwrap_or(sidebar::WIDTH);
        div()
            .relative()
            .flex_none()
            .h_full()
            .child(sidebar::render(&state, width, cx))
            .child(
                div()
                    .id("sidebar-edge")
                    .absolute()
                    .top_0()
                    .bottom_0()
                    .right(px(-3.0))
                    .w(px(6.0))
                    .cursor_col_resize()
                    .hover(|edge| edge.bg(rgb(theme::LINE4)))
                    .on_drag(SidebarDrag, |_, _, _, cx| cx.new(|_| EmptyView)),
            )
            .into_any_element()
    }
}
