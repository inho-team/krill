//! Root view: sidebar, the visible tab's split panes and connection state.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;

use futures::StreamExt;
use futures::channel::mpsc::UnboundedReceiver;
use gpui::{
    AnyElement, AsyncWindowContext, Context, Entity, IntoElement, MouseButton, MouseDownEvent,
    Render, WeakEntity, Window, div, prelude::*, px, rgb,
};
use krill_client::Client;
use krill_client::layout::edit::{pane_at, pane_path, panes, set_ratio};
use krill_client::layout::save::{self, SaveError};
use krill_client::layout::{EditError, PanePath};
use krill_client::watch::{Phase, TrackedTerm, WatchSnapshot};
use krill_protocol::api::TermId;
use krill_protocol::layout::Layout;

use crate::daemon::{self, DesktopError};
use crate::grid::color::{BACKGROUND, FOREGROUND};
use crate::machine::{self, Machine};
use crate::model::{self, View};
use crate::pane::{self, Buttons, Pane, PaneAction};
use crate::sheet::{self, RatioOverride, Sheet};
use crate::sidebar;
use crate::terminal_view::{self, Attachment, TerminalView};

const NEW_COLS: u16 = 80;
const NEW_ROWS: u16 = 24;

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
    /// Terminals whose attach runs in the background.
    pending: HashSet<TermId>,
    /// Attach failures of this connection; they are not retried until it changes.
    attach_errors: HashMap<TermId, String>,
    hovered: Option<PanePath>,
    menu: Option<PanePath>,
    ratio: Option<RatioOverride>,
    sheet_size: Option<(f32, f32)>,
    home: Option<PathBuf>,
    spawning: bool,
    /// Banner for the last failed operation; the next operation that succeeds clears it.
    error: Option<String>,
}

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
            pending: HashSet::new(),
            attach_errors: HashMap::new(),
            hovered: None,
            menu: None,
            ratio: None,
            sheet_size: None,
            home,
            spawning: false,
            error: None,
        };
        workspace.start_machine(window, cx);
        workspace
    }

    fn start_machine(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        match daemon::connector().and_then(Machine::start) {
            Ok(mut started) => {
                if let Some(updates) = started.take_updates() {
                    listen(updates, window, cx);
                }
                self.machine = Some(started);
                self.error = None;
            }
            Err(error) => self.error = Some(error.to_string()),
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

    fn apply(&mut self, snapshot: WatchSnapshot, window: &mut Window, cx: &mut Context<'_, Self>) {
        // A new generation is a new connection, so streams attached over the old one are dead.
        if snapshot.phase != Phase::Live || snapshot.generation != self.generation {
            self.views.clear();
            self.pending.clear();
            self.attach_errors.clear();
        }
        let generation_changed = snapshot.generation != self.generation;
        let layout = machine::parse_layout(&snapshot);
        self.generation = snapshot.generation;
        self.phase = snapshot.phase;
        self.connection_error = snapshot.last_error;
        self.terms = snapshot.terms;
        let focus = self.view.focus.clone();
        if let Some(layout) = layout {
            self.set_layout(layout, generation_changed);
        }
        self.sync_views(window, cx);
        if self.view.focus != focus {
            self.focus_terminal(window, cx);
        }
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
        if self.view.focus.is_none() {
            self.view.focus = self.view.zoom.clone().or_else(|| {
                self.visible_panes(&layout)
                    .into_iter()
                    .next()
                    .map(|(path, _)| path)
            });
        }
        self.layout = Some(layout);
    }

    /// Returns the panes drawn for the active tab: all of them, or only the zoomed one.
    fn visible_panes(&self, layout: &Layout) -> Vec<(PanePath, Option<TermId>)> {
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

    /// Attaches the terminals now on screen and detaches the rest.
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
        self.views.retain(|id, _| wanted.contains(id));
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
        // The pane was hidden while attaching; dropping the attachment detaches it.
        if !self.is_visible(id) {
            return;
        }
        match attached {
            Ok(attachment) => {
                let view = cx.new(|cx| TerminalView::new(attachment, cx));
                drop(self.views.insert(id, view));
                self.error = None;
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

    /// Gives keyboard focus to the focused pane's terminal if it is attached.
    fn focus_terminal(&self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if let Some(view) = self.focused_term().and_then(|id| self.views.get(&id)) {
            view.update(cx, |view, cx| view.focus(window, cx));
        }
    }

    fn show_error(&mut self, message: String, cx: &mut Context<'_, Self>) {
        if self.error.as_ref() != Some(&message) {
            self.error = Some(message);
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
                pane_path(&tab.root, id).map(|path| (space.id.as_str(), tab.id.as_str(), path))
            })
        });
        let Some((space, tab, path)) = found else {
            self.show_error("이 터미널은 어느 탭에도 놓여 있지 않습니다.".to_owned(), cx);
            return;
        };
        self.view.select_tab(space, tab);
        self.view.reconcile(layout);
        self.view.focus_pane(path);
        self.error = None;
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
            // Opening and closing terminals goes through the daemon; the actions module
            // wires these.
            PaneAction::Split(..) | PaneAction::Close(..) => {}
        }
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
        let save = cx
            .background_executor()
            .spawn(async move { save::apply(&client, &base, &set_ratio(&tab, path, ratio)) });
        cx.spawn_in(window, async move |this, cx| {
            let saved = save.await;
            drop(this.update_in(cx, |this, window, cx| {
                this.ratio_saved(&saving, saved, window, cx);
            }));
        })
        .detach();
    }

    fn ratio_saved(
        &mut self,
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
                if let Some(machine) = &self.machine {
                    machine.accept_layout(&layout);
                }
                self.set_layout(layout, false);
                self.error = None;
                self.sync_views(window, cx);
            }
            Err(error) => self.error = Some(save_message(&error)),
        }
        cx.notify();
    }

    /// Starts a login shell in the background; it is listed but not placed in a pane.
    pub fn new_terminal(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.spawning {
            return;
        }
        let Some(client) = self.client() else {
            return;
        };
        self.spawning = true;
        let spawn = cx
            .background_executor()
            .spawn(async move { daemon::spawn_shell(&client, NEW_COLS, NEW_ROWS) });
        cx.spawn_in(window, async move |this, cx| {
            let spawned = spawn.await;
            drop(this.update_in(cx, |this, _, cx| this.spawned(spawned.err(), cx)));
        })
        .detach();
    }

    fn spawned(&mut self, error: Option<DesktopError>, cx: &mut Context<'_, Self>) {
        self.spawning = false;
        self.error = error.map(|error| error.to_string());
        cx.notify();
    }

    fn status(&self) -> Option<String> {
        let state = match self.phase {
            Phase::Live => return None,
            Phase::Connecting if self.machine.is_none() => return None,
            Phase::Connecting => "krill 데몬에 연결하는 중입니다…",
            Phase::Reconnecting => "krill 데몬과 연결이 끊겨 다시 연결하는 중입니다…",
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
                        .then(|| "터미널을 찾을 수 없습니다".to_owned())
                })
        } else {
            Some("연결 끊김".to_owned())
        };
        Pane {
            path: path.clone(),
            // The branch cache arrives with the sidebar's space list.
            title: pane::header_text(info, self.home.as_deref(), None),
            dot: pane::status_color(info),
            focused,
            zoomed: self.view.zoom.as_ref() == Some(path),
            buttons,
            notice,
            view: term.and_then(|id| self.views.get(&id).cloned()),
        }
    }

    /// Draws the active tab's panes, or a hint when there is no tab to show.
    fn render_tab(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let tab = self
            .layout
            .as_ref()
            .and_then(|layout| self.view.active_tab(layout));
        let Some(tab) = tab else {
            let hint = if self.layout.is_some() {
                "열린 탭이 없습니다."
            } else {
                "레이아웃을 불러오는 중입니다…"
            };
            return div().p_3().child(hint).into_any_element();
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

/// Describes a failed layout save to the user.
fn save_message(error: &SaveError) -> String {
    match error {
        SaveError::Edit(EditError::Conflict) => {
            "레이아웃이 다른 곳에서 바뀌었습니다. 다시 시도하세요.".to_owned()
        }
        other => format!("작업에 실패했습니다: {other}"),
    }
}

/// Feeds snapshots to the workspace on the UI thread.
///
/// The loop ends by itself: dropping the workspace drops its [`Machine`],
/// whose watch then drops the sending side of the channel.
fn listen(
    updates: UnboundedReceiver<WatchSnapshot>,
    window: &Window,
    cx: &mut Context<'_, Workspace>,
) {
    cx.spawn_in(window, async move |this, cx| {
        receive(this, updates, cx).await;
    })
    .detach();
}

/// Applies snapshots until the channel closes or the workspace is gone.
async fn receive(
    workspace: WeakEntity<Workspace>,
    mut updates: UnboundedReceiver<WatchSnapshot>,
    cx: &mut AsyncWindowContext,
) {
    while let Some(mut snapshot) = updates.next().await {
        // Only the newest state matters, so a burst is applied once.
        while let Ok(newer) = updates.try_recv() {
            snapshot = newer;
        }
        let applied = workspace.update_in(cx, |workspace, window, cx| {
            workspace.apply(snapshot, window, cx);
        });
        if applied.is_err() {
            break;
        }
    }
}

impl Render for Workspace {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let banners = self.status().into_iter().chain(self.error.clone());
        let reconnect = (self.phase != Phase::Live).then(|| {
            div()
                .id("reconnect")
                .m_3()
                .px_3()
                .py_1()
                .self_start()
                .rounded_md()
                .bg(rgb(0x002a_2c33))
                .cursor_pointer()
                .child("다시 연결")
                .on_click(cx.listener(|this, _, window, cx| this.reconnect(window, cx)))
        });
        let main = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .h_full()
            .children(banners.map(|text| div().px_3().py_2().bg(rgb(0x003a_2a2a)).child(text)))
            .children(reconnect)
            .child(self.render_tab(cx));
        let selected = self.focused_term();
        let body = div()
            .flex()
            .flex_1()
            .min_h_0()
            .child(sidebar::render(&self.terms, selected, cx))
            .child(main);
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(rgb(BACKGROUND.0))
            .text_color(rgb(FOREGROUND.0))
            .when(cfg!(target_os = "macos"), |root| root.child(title_bar()))
            .child(body)
    }
}

/// Height of the macOS bar drawn under the transparent system titlebar.
const TITLE_BAR_HEIGHT: f32 = 40.0;

/// Dark bar that replaces the light system titlebar on macOS.
///
/// It moves the window when dragged and zooms it on double click, like the
/// native titlebar it covers.
fn title_bar() -> impl IntoElement {
    div()
        .id("title-bar")
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .h(px(TITLE_BAR_HEIGHT))
        .w_full()
        .bg(rgb(sidebar::BACKGROUND))
        .text_xs()
        .text_color(rgb(sidebar::MUTED))
        .child("krill")
        .on_mouse_down(MouseButton::Left, |event: &MouseDownEvent, window, _| {
            if event.click_count == 2 {
                window.titlebar_double_click();
            } else {
                window.start_window_move();
            }
        })
}
