//! The right panel's place in the window: opening, width, and which worktree it shows.

use gpui::{
    AnyElement, Context, DragMoveEvent, EmptyView, Entity, IntoElement, KeyDownEvent, Subscription,
    Window, div, prelude::*, px, rgb,
};
use krill_client::watch::Phase;

use super::Workspace;
use crate::panel::{Panel, PanelEvent};
use crate::theme;

/// Width of the panel until the user drags it.
const WIDTH: f32 = 340.0;
const MIN_WIDTH: f32 = 260.0;
const MAX_WIDTH: f32 = 640.0;
/// Below this window width the panel folds away by itself.
pub(super) const NARROW_WINDOW: f32 = 980.0;

/// Panel state kept by this client only.
#[derive(Default)]
pub(super) struct RightPanel {
    pub(super) open: bool,
    width: Option<f32>,
    /// The panel of the current connection.
    entity: Option<(u64, Entity<Panel>)>,
    /// Events of that panel.
    events: Option<Subscription>,
}

impl RightPanel {
    /// Drops the panel of the machine shown so far.
    pub(super) fn forget_machine(&mut self) {
        self.entity = None;
        self.events = None;
    }
}

/// Payload of a panel edge drag.
struct PanelDrag;

/// Returns whether `event` toggles the panel: Cmd+Shift+B, or Ctrl+Shift+B on Windows.
#[must_use]
pub(super) fn is_panel_key(event: &KeyDownEvent) -> bool {
    let modifiers = &event.keystroke.modifiers;
    let primary = if cfg!(windows) {
        modifiers.control && !modifiers.platform
    } else {
        modifiers.platform && !modifiers.control
    };
    primary && modifiers.shift && !modifiers.alt && event.keystroke.key.eq_ignore_ascii_case("b")
}

/// Returns whether `event` opens the project search: Cmd+Shift+F, or Ctrl+Shift+F on Windows.
#[must_use]
pub(super) fn is_search_key(event: &KeyDownEvent) -> bool {
    let modifiers = &event.keystroke.modifiers;
    let primary = if cfg!(windows) {
        modifiers.control && !modifiers.platform
    } else {
        modifiers.platform && !modifiers.control
    };
    primary && modifiers.shift && !modifiers.alt && event.keystroke.key.eq_ignore_ascii_case("f")
}

impl Workspace {
    /// Opens the panel on its Search tab, filled with the shown file's short selection.
    pub(super) fn find_in_project(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let prefill = self
            .shown_file_view()
            .and_then(|view| view.read(cx).selected_query());
        if !self.right.open {
            self.right.open = true;
            self.sync_panel(window, cx);
        }
        if let Some((_, panel)) = &self.right.entity {
            panel.update(cx, |panel, cx| {
                panel.show_search(prefill.as_deref(), window, cx);
            });
        }
        cx.notify();
    }

    /// Opens or closes the right panel.
    pub(super) fn toggle_panel(&mut self, window: &Window, cx: &mut Context<'_, Self>) {
        self.right.open = !self.right.open;
        self.sync_panel(window, cx);
        cx.notify();
    }

    /// Keeps a panel for the live connection while the panel is open, and drops it otherwise.
    pub(super) fn sync_panel(&mut self, window: &Window, cx: &mut Context<'_, Self>) {
        let client = (self.right.open && self.phase == Phase::Live)
            .then(|| self.client())
            .flatten();
        let Some(client) = client else {
            self.right.forget_machine();
            return;
        };
        let current = self
            .right
            .entity
            .as_ref()
            .is_some_and(|(generation, _)| *generation == self.generation);
        if !current {
            let panel = cx.new(|cx| Panel::new(client, cx));
            self.right.events =
                Some(
                    cx.subscribe_in(&panel, window, |this, _, event: &PanelEvent, window, cx| {
                        this.panel_event(event, window, cx);
                    }),
                );
            self.right.entity = Some((self.generation, panel));
        }
        self.panel_target(cx);
    }

    /// Reacts to a change the panel saw.
    fn panel_event(&mut self, event: &PanelEvent, window: &mut Window, cx: &mut Context<'_, Self>) {
        match event {
            // A checkout in the panel or a terminal moves the header label too.
            PanelEvent::BranchChanged => {
                self.branches.refresh();
                self.load_branch(cx);
            }
            PanelEvent::OpenFile(path) => self.open_file(path, window, cx),
            PanelEvent::OpenAt { path, jump } => self.open_file_at(path, *jump, window, cx),
            PanelEvent::OpenWiki { page, title } => self.open_wiki(page, title, window, cx),
            PanelEvent::WikiChanged => self.reload_wiki_pages(cx),
            PanelEvent::ReviewBatch(batch) => self.open_inbox(Some(*batch), window, cx),
        }
    }

    /// Points the panel at the focused terminal's folder.
    pub(super) fn panel_target(&self, cx: &mut Context<'_, Self>) {
        let Some((_, panel)) = &self.right.entity else {
            return;
        };
        let cwd = self
            .focused_term()
            .and_then(|id| self.info(id))
            .and_then(|info| info.cwd.as_ref())
            .map(|cwd| cwd.to_string_lossy().into_owned());
        panel.update(cx, |panel, cx| panel.target(cwd, cx));
    }

    /// Draws the open panel with its drag edge, unless the window is too narrow.
    pub(super) fn render_panel(
        &self,
        window: &Window,
        cx: &mut Context<'_, Self>,
    ) -> Option<AnyElement> {
        let (_, panel) = self.right.entity.as_ref()?;
        if f32::from(window.viewport_size().width) < NARROW_WINDOW {
            return None;
        }
        let width = self.right.width.unwrap_or(WIDTH);
        Some(
            div()
                .relative()
                .flex_none()
                .w(px(width))
                .h_full()
                .border_l_1()
                .border_color(rgb(theme::LINE))
                .child(panel.clone())
                .child(
                    div()
                        .id("panel-edge")
                        .absolute()
                        .top_0()
                        .bottom_0()
                        .left(px(-3.0))
                        .w(px(6.0))
                        .cursor_col_resize()
                        .hover(|edge| edge.bg(rgb(theme::LINE4)))
                        .on_drag(PanelDrag, |_, _, _, cx| cx.new(|_| EmptyView)),
                )
                .on_drag_move(
                    cx.listener(|this, event: &DragMoveEvent<PanelDrag>, window, cx| {
                        let right = f32::from(window.viewport_size().width);
                        let width = right - f32::from(event.event.position.x);
                        this.right.width = Some(width.clamp(MIN_WIDTH, MAX_WIDTH));
                        cx.notify();
                    }),
                )
                .into_any_element(),
        )
    }

    /// The tab row button that opens and closes the panel.
    pub(super) fn panel_button(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        div()
            .id("panel-toggle")
            .flex_none()
            .mx_1()
            .px_2()
            .rounded_sm()
            .cursor_pointer()
            .text_color(rgb(if self.right.open {
                theme::TEXT
            } else {
                theme::MUTED
            }))
            .hover(|style| style.bg(rgb(theme::HOVER)))
            .child("▥")
            .on_click(cx.listener(|this, _, window, cx| this.toggle_panel(window, cx)))
            .into_any_element()
    }
}
