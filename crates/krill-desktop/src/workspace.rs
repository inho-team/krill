//! Root view: sidebar, the selected terminal and connection state.

use std::sync::Arc;

use futures::StreamExt;
use futures::channel::mpsc::UnboundedReceiver;
use gpui::{
    AsyncWindowContext, Context, Entity, IntoElement, MouseButton, MouseDownEvent, Render,
    WeakEntity, Window, div, prelude::*, px, rgb,
};
use krill_client::Client;
use krill_client::watch::{Phase, TrackedTerm, WatchSnapshot};
use krill_protocol::api::TermId;
use krill_protocol::layout::Layout;

use crate::daemon::{self, DesktopError};
use crate::grid::color::{BACKGROUND, FOREGROUND};
use crate::machine::{self, Machine};
use crate::model::{self, View};
use crate::sidebar;
use crate::terminal_view::{self, Attachment, TerminalView};

const NEW_COLS: u16 = 80;
const NEW_ROWS: u16 = 24;

/// The desktop window's content.
///
/// State arrives as [`WatchSnapshot`]s from a [`Machine`]; every daemon call
/// runs on the background executor so the UI thread never blocks on it.
pub struct Workspace {
    machine: Option<Machine>,
    phase: Phase,
    generation: u64,
    /// Connection generation for which a terminal was last picked automatically.
    auto_generation: u64,
    connection_error: Option<String>,
    terms: Vec<TrackedTerm>,
    layout: Option<Layout>,
    view: View,
    selected: Option<TermId>,
    terminal: Option<Entity<TerminalView>>,
    attaching: Option<TermId>,
    spawning: bool,
    started_shell: bool,
    error: Option<String>,
}

impl Workspace {
    /// Starts watching the daemon; the first live snapshot shows a running terminal or a new shell.
    pub fn new(window: &mut Window, cx: &mut Context<'_, Self>) -> Self {
        let mut workspace = Self {
            machine: None,
            phase: Phase::Connecting,
            generation: 0,
            auto_generation: 0,
            connection_error: None,
            terms: Vec::new(),
            layout: None,
            view: View::default(),
            selected: None,
            terminal: None,
            attaching: None,
            spawning: false,
            started_shell: false,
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
            self.terminal = None;
            self.attaching = None;
        }
        if let Some(layout) = machine::parse_layout(&snapshot) {
            self.view.reconcile(&layout);
            self.layout = Some(layout);
        }
        self.generation = snapshot.generation;
        self.phase = snapshot.phase;
        self.connection_error = snapshot.last_error;
        self.terms = snapshot.terms;
        // Picking once per connection keeps a failing attach from retrying on every snapshot.
        if self.phase == Phase::Live && self.auto_generation != self.generation {
            self.auto_generation = self.generation;
            self.ensure_terminal(window, cx);
        }
        cx.notify();
    }

    /// Shows the selected or first running terminal, starting one shell if none runs.
    fn ensure_terminal(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.terminal.is_some() || self.attaching.is_some() || self.spawning {
            return;
        }
        let running = |id: TermId| {
            self.terms
                .iter()
                .any(|term| term.info.id == id && model::is_running(term.info.state))
        };
        let target = self.selected.filter(|id| running(*id)).or_else(|| {
            self.terms
                .iter()
                .find(|term| model::is_running(term.info.state))
                .map(|term| term.info.id)
        });
        match target {
            Some(id) => self.select(id, window, cx),
            None if !self.started_shell => self.new_terminal(window, cx),
            None => {}
        }
    }

    fn show_error(&mut self, message: String, cx: &mut Context<'_, Self>) {
        if self.error.as_ref() != Some(&message) {
            self.error = Some(message);
            cx.notify();
        }
    }

    /// Attaches terminal `id` in the background and shows it in place of the current one.
    pub fn select(&mut self, id: TermId, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.selected == Some(id) && (self.terminal.is_some() || self.attaching == Some(id)) {
            return;
        }
        let Some(client) = self.client() else {
            return;
        };
        self.selected = Some(id);
        self.attaching = Some(id);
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
        cx.notify();
    }

    fn attached(
        &mut self,
        id: TermId,
        generation: u64,
        attached: Result<Attachment, DesktopError>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        // A later selection or a new connection superseded this attach.
        if self.attaching != Some(id) || self.generation != generation {
            return;
        }
        self.attaching = None;
        match attached {
            Ok(attachment) => {
                // Dropping the old view detaches it before the new one draws.
                self.terminal = None;
                let view = cx.new(|cx| TerminalView::new(attachment, cx));
                view.update(cx, |view, cx| view.focus(window, cx));
                self.terminal = Some(view);
                self.error = None;
            }
            Err(error) => self.error = Some(error.to_string()),
        }
        cx.notify();
    }

    /// Starts a login shell in the background and shows it.
    pub fn new_terminal(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.spawning {
            return;
        }
        let Some(client) = self.client() else {
            return;
        };
        self.spawning = true;
        self.started_shell = true;
        let spawn = cx
            .background_executor()
            .spawn(async move { daemon::spawn_shell(&client, NEW_COLS, NEW_ROWS) });
        cx.spawn_in(window, async move |this, cx| {
            let spawned = spawn.await;
            drop(this.update_in(cx, |this, window, cx| {
                this.spawning = false;
                match spawned {
                    Ok(id) => this.select(id, window, cx),
                    Err(error) => this.show_error(error.to_string(), cx),
                }
            }));
        })
        .detach();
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
        let main = div()
            .flex()
            .flex_col()
            .flex_1()
            .h_full()
            .children(banners.map(|text| div().px_3().py_2().bg(rgb(0x003a_2a2a)).child(text)));
        let main = if self.phase != Phase::Live {
            main.child(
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
                    .on_click(cx.listener(|this, _, window, cx| this.reconnect(window, cx))),
            )
        } else if let Some(terminal) = &self.terminal {
            main.child(terminal.clone())
        } else {
            main.child(div().p_3().child("왼쪽에서 터미널을 고르거나 새로 여세요."))
        };
        let body = div()
            .flex()
            .flex_1()
            .min_h_0()
            .child(sidebar::render(&self.terms, self.selected, cx))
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
