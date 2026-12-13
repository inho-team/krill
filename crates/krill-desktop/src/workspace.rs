//! Root view: sidebar, the selected terminal and connection errors.

use std::time::Duration;

use gpui::{
    AsyncApp, Context, Entity, IntoElement, MouseButton, MouseDownEvent, Render, Task, WeakEntity,
    Window, div, prelude::*, px, rgb,
};
use krill_client::Client;
use krill_protocol::api::TermId;

use crate::daemon::{self, TermEntry};
use crate::grid::color::{BACKGROUND, FOREGROUND};
use crate::sidebar;
use crate::terminal_view::{self, TerminalView};

const REFRESH: Duration = Duration::from_secs(2);
const NEW_COLS: u16 = 80;
const NEW_ROWS: u16 = 24;

/// The desktop window's content.
pub struct Workspace {
    client: Option<Client>,
    entries: Vec<TermEntry>,
    selected: Option<TermId>,
    view: Option<Entity<TerminalView>>,
    error: Option<String>,
    _refresh: Task<()>,
}

impl Workspace {
    /// Connects to the daemon and shows the first running terminal, starting a shell if none runs.
    pub fn new(window: &mut Window, cx: &mut Context<'_, Self>) -> Self {
        let refresh = cx.spawn(async move |this, cx| refresh_periodically(this, cx).await);
        let mut workspace = Self {
            client: None,
            entries: Vec::new(),
            selected: None,
            view: None,
            error: None,
            _refresh: refresh,
        };
        workspace.reconnect(window, cx);
        workspace
    }

    fn reconnect(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        match daemon::connect() {
            Ok(client) => {
                self.client = Some(client);
                self.error = None;
                self.refresh(cx);
                match self
                    .entries
                    .iter()
                    .find(|entry| entry.running)
                    .map(|entry| entry.id)
                {
                    Some(id) => self.select(id, window, cx),
                    None => self.new_terminal(window, cx),
                }
            }
            Err(error) => {
                self.client = None;
                self.error = Some(error.to_string());
            }
        }
        cx.notify();
    }

    fn refresh(&mut self, cx: &mut Context<'_, Self>) {
        let Some(client) = &self.client else {
            return;
        };
        match daemon::terminals(client) {
            Ok(entries) => {
                if sidebar::changed(&self.entries, &entries) {
                    self.entries = entries;
                    cx.notify();
                }
            }
            Err(error) => {
                // A failed list means the connection itself is gone; dropping it is what
                // brings up the reconnect screen instead of a dead terminal.
                self.client = None;
                self.view = None;
                self.selected = None;
                self.error = Some(error.to_string());
                cx.notify();
            }
        }
    }

    fn show_error(&mut self, message: String, cx: &mut Context<'_, Self>) {
        if self.error.as_ref() != Some(&message) {
            self.error = Some(message);
            cx.notify();
        }
    }

    /// Attaches terminal `id` in place of the current one.
    pub fn select(&mut self, id: TermId, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.selected == Some(id) && self.view.is_some() {
            return;
        }
        let Some(client) = &self.client else {
            return;
        };
        match terminal_view::attach(client, id) {
            Ok(attachment) => {
                // Dropping the old view detaches it before the new one draws.
                self.view = None;
                let view = cx.new(|cx| TerminalView::new(attachment, cx));
                view.update(cx, |view, cx| view.focus(window, cx));
                self.view = Some(view);
                self.selected = Some(id);
                self.error = None;
            }
            Err(error) => self.error = Some(error.to_string()),
        }
        cx.notify();
    }

    /// Starts a login shell and shows it.
    pub fn new_terminal(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(client) = &self.client else {
            return;
        };
        match daemon::spawn_shell(client, NEW_COLS, NEW_ROWS) {
            Ok(id) => {
                self.refresh(cx);
                self.select(id, window, cx);
            }
            Err(error) => self.show_error(error.to_string(), cx),
        }
    }
}

async fn refresh_periodically(workspace: WeakEntity<Workspace>, cx: &mut AsyncApp) {
    loop {
        cx.background_executor().timer(REFRESH).await;
        if workspace.update(cx, Workspace::refresh).is_err() {
            break;
        }
    }
}

impl Render for Workspace {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let main = div().flex().flex_col().flex_1().h_full().children(
            self.error
                .clone()
                .map(|error| div().px_3().py_2().bg(rgb(0x003a_2a2a)).child(error)),
        );
        let main = if self.client.is_none() {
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
        } else if let Some(view) = &self.view {
            main.child(view.clone())
        } else {
            main.child(div().p_3().child("왼쪽에서 터미널을 고르거나 새로 여세요."))
        };
        let body = div()
            .flex()
            .flex_1()
            .min_h_0()
            .child(sidebar::render(&self.entries, self.selected, cx))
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
