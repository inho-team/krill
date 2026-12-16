//! Things drawn over the workspace: the command palette, Go to and the corner notices.

use gpui::{
    AnyElement, Context, Entity, FontWeight, HighlightStyle, KeyDownEvent, MouseButton,
    ScrollHandle, SharedString, StyledText, Subscription, Window, div, prelude::*, px, rgb, rgba,
};

use krill_client::ClientError;
use krill_protocol::editor::{SearchFilesParams, SearchFilesResult};
use krill_protocol::errors::SEARCH_CANCELLED;

use super::Workspace;
use crate::picker::{self, Command, Item, Row};
use crate::quick_open::{self, QuickOpen};
use crate::search_panel::search_error;
use crate::sidebar::SidebarTab;
use crate::tab_row::ChromeAction;
use crate::text;
use crate::text_field::{FieldEvent, TextField};
use crate::theme;
use crate::toasts;

/// Which picker is open.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum PickerKind {
    /// Command palette.
    Palette,
    /// Go to.
    GoTo,
    /// Quick open: files of the selected space by name.
    Files,
}

/// An open picker.
pub(super) struct OpenPicker {
    kind: PickerKind,
    field: Entity<TextField>,
    /// Index of the chosen item among the pickable rows.
    selected: usize,
    /// Whether Go to shows the quiet spaces it folds by default.
    show_quiet: bool,
    scroll: ScrollHandle,
    /// The daemon's answers for quick open.
    files: QuickOpen,
    /// Field events and edits; dropping them with the picker ends it quietly.
    _subscriptions: [Subscription; 2],
}

/// Returns whether `event` opens the palette: Cmd+Shift+P, or Ctrl+Shift+P on Windows.
#[must_use]
pub(super) fn is_palette_key(event: &KeyDownEvent) -> bool {
    let modifiers = &event.keystroke.modifiers;
    let primary = if cfg!(windows) {
        modifiers.control && !modifiers.platform
    } else {
        modifiers.platform && !modifiers.control
    };
    primary && modifiers.shift && !modifiers.alt && event.keystroke.key.eq_ignore_ascii_case("p")
}

/// Returns whether `event` opens quick open: Cmd+P, or Ctrl+P on Windows.
///
/// On Windows Ctrl+P also moves through a shell's history, so the caller takes it
/// only while a file tab is on screen.
#[must_use]
pub(super) fn is_quick_open_key(event: &KeyDownEvent) -> bool {
    let modifiers = &event.keystroke.modifiers;
    let primary = if cfg!(windows) {
        modifiers.control && !modifiers.platform
    } else {
        modifiers.platform && !modifiers.control
    };
    primary && !modifiers.shift && !modifiers.alt && event.keystroke.key.eq_ignore_ascii_case("p")
}

/// Returns whether `event` opens settings: Cmd+, or Ctrl+, on Windows.
#[must_use]
pub(super) fn is_settings_key(event: &KeyDownEvent) -> bool {
    let modifiers = &event.keystroke.modifiers;
    let primary = if cfg!(windows) {
        modifiers.control && !modifiers.platform
    } else {
        modifiers.platform && !modifiers.control
    };
    primary && !modifiers.shift && !modifiers.alt && event.keystroke.key == ","
}

impl Workspace {
    /// Opens picker `kind`, replacing any open one.
    pub(super) fn open_picker(
        &mut self,
        kind: PickerKind,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let placeholder = match kind {
            PickerKind::Palette => text::workspace::PALETTE_PLACEHOLDER.get(),
            PickerKind::GoTo => text::workspace::GO_TO_PLACEHOLDER.get(),
            PickerKind::Files => text::search::OPEN_FILE_PLACEHOLDER.get(),
        };
        let field = cx.new(|cx| TextField::new("", cx).with_placeholder(placeholder.to_owned()));
        let events =
            cx.subscribe_in(
                &field,
                window,
                |this, _, event: &FieldEvent, window, cx| match event {
                    FieldEvent::Submit(_) => this.pick(None, window, cx),
                    FieldEvent::Cancel => this.close_picker(window, cx),
                },
            );
        let edits = cx.observe(&field, |this, _, cx| {
            if let Some(open) = this.picker.as_mut() {
                open.selected = 0;
                open.scroll.scroll_to_item(0);
            }
            this.ask_files(cx);
            cx.notify();
        });
        let root = (kind == PickerKind::Files)
            .then(|| self.selected_space().map(|space| space.path.clone()))
            .flatten();
        field.update(cx, |field, cx| field.focus(window, cx));
        self.picker = Some(OpenPicker {
            kind,
            field,
            selected: 0,
            show_quiet: false,
            scroll: ScrollHandle::new(),
            files: QuickOpen::new(root),
            _subscriptions: [events, edits],
        });
        cx.notify();
    }

    fn close_picker(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.picker.take().is_some() {
            self.focus_terminal(window, cx);
            cx.notify();
        }
    }

    fn picker_rows(&self, open: &OpenPicker, cx: &Context<'_, Self>) -> Vec<Row> {
        let query = open.field.read(cx).text();
        let spaces = self
            .layout
            .as_ref()
            .map_or(&[][..], |layout| layout.spaces.as_slice());
        let has_space = self.selected_space().is_some();
        match open.kind {
            PickerKind::Palette => {
                let entries = picker::palette_entries(spaces, &self.terms, &self.recent, has_space);
                picker::palette_rows(&entries, query)
            }
            PickerKind::GoTo => {
                let found = picker::destinations(spaces, &self.terms, self.selected_space());
                picker::goto_rows(&found, query, open.show_quiet, has_space)
            }
            PickerKind::Files => open.files.rows(query),
        }
    }

    /// Asks the daemon for files matching the quick open query after a short pause.
    ///
    /// The daemon cancels an older ranked search of this connection when a newer one
    /// comes, and answers that are not the newest are dropped here.
    fn ask_files(&mut self, cx: &mut Context<'_, Self>) {
        let client = self.client();
        let Some(open) = self
            .picker
            .as_mut()
            .filter(|open| open.kind == PickerKind::Files)
        else {
            return;
        };
        let typed = open.field.read(cx).text().to_owned();
        let query = quick_open::parse(&typed).query.to_owned();
        let (Some(seq), Some(root), Some(client)) =
            (open.files.ask(&query), open.files.root.clone(), client)
        else {
            return;
        };
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(quick_open::DEBOUNCE).await;
            let still = this.update(cx, |this, _| {
                this.picker
                    .as_ref()
                    .is_some_and(|open| open.files.seq == seq)
            });
            if !matches!(still, Ok(true)) {
                return;
            }
            let params = SearchFilesParams {
                root,
                query: Some(query),
                limit: Some(quick_open::LIMIT),
                recent_paths: Vec::new(),
            };
            let answer = cx
                .background_executor()
                .spawn(async move { client.search_files(&params) })
                .await;
            drop(this.update(cx, |this, cx| this.files_answered(seq, answer, cx)));
        })
        .detach();
    }

    fn files_answered(
        &mut self,
        seq: u64,
        answer: Result<SearchFilesResult, ClientError>,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(open) = self.picker.as_mut() else {
            return;
        };
        let answer = match answer {
            Ok(result) => Ok((result.paths, result.truncated)),
            // A newer query replaced this one; its own answer follows.
            Err(ClientError::Rpc(error)) if error.message == SEARCH_CANCELLED => return,
            Err(error) => Err(search_error(&error)),
        };
        if open.files.answer(seq, answer) {
            cx.notify();
        }
    }

    fn move_selection(&mut self, step: isize, cx: &mut Context<'_, Self>) {
        let Some(open) = self.picker.as_ref() else {
            return;
        };
        let rows = self.picker_rows(open, cx);
        let items: Vec<usize> = rows
            .iter()
            .enumerate()
            .filter(|(_, row)| row.item().is_some())
            .map(|(index, _)| index)
            .collect();
        let Some(last) = items.len().checked_sub(1) else {
            return;
        };
        if let Some(open) = self.picker.as_mut() {
            open.selected = open.selected.saturating_add_signed(step).min(last);
            if let Some(row) = items.get(open.selected) {
                open.scroll.scroll_to_item(*row);
            }
        }
        cx.notify();
    }

    fn picker_key(&mut self, event: &KeyDownEvent, _: &mut Window, cx: &mut Context<'_, Self>) {
        let step = match event.keystroke.key.as_str() {
            "up" => -1,
            "down" => 1,
            _ => return,
        };
        self.move_selection(step, cx);
        cx.stop_propagation();
    }

    /// Runs the item at `index` among pickable rows, or the chosen one, and closes the picker.
    fn pick(&mut self, index: Option<usize>, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(open) = self.picker.as_ref() else {
            return;
        };
        let rows = self.picker_rows(open, cx);
        let wanted = index.unwrap_or(open.selected);
        let Some(item) = rows
            .into_iter()
            .filter_map(|row| match row {
                Row::Item(item) => Some(item),
                Row::Header(_) => None,
            })
            .nth(wanted)
        else {
            return;
        };
        if item.command == Command::ShowQuiet {
            if let Some(open) = self.picker.as_mut() {
                open.show_quiet = true;
            }
            cx.notify();
            return;
        }
        if let Some(id) = &item.recent_id {
            picker::remember(&mut self.recent, id);
        }
        self.close_picker(window, cx);
        self.run_command(item.command, window, cx);
    }

    fn run_command(&mut self, command: Command, window: &mut Window, cx: &mut Context<'_, Self>) {
        match command {
            Command::ShowTab { space, tab } => {
                self.chrome_action(ChromeAction::SelectSpace(space), window, cx);
                self.chrome_action(ChromeAction::SelectTab(tab), window, cx);
            }
            Command::ShowTerminal(id) => self.show_terminal(id, window, cx),
            Command::SelectSpace(id) => {
                self.chrome_action(ChromeAction::SelectSpace(id), window, cx);
            }
            Command::GoTo => self.open_picker(PickerKind::GoTo, window, cx),
            Command::NewTab => self.chrome_action(ChromeAction::NewTab, window, cx),
            Command::NewSpace => self.chrome_action(ChromeAction::NewSpace, window, cx),
            Command::ToggleSidebar => self.toggle_sidebar(cx),
            Command::OpenSettings => self.open_settings(super::settings::Page::General, window, cx),
            Command::ShowQuiet => {}
            Command::OpenFilePicker => self.open_picker(PickerKind::Files, window, cx),
            Command::FindInProject => self.find_in_project(window, cx),
            Command::OpenInbox => self.open_inbox(None, window, cx),
            Command::OpenBrowser => self.open_browser(None, window, cx),
            Command::OpenFile { path, jump } => match jump {
                Some(jump) => self.open_file_at(&path, jump, window, cx),
                None => self.open_file(&path, window, cx),
            },
        }
    }

    /// Folds the sidebar to a rail or unfolds it; unfolding shows the agents.
    pub fn toggle_sidebar(&mut self, cx: &mut Context<'_, Self>) {
        self.sidebar.folded = !self.sidebar.folded;
        if !self.sidebar.folded && self.sidebar.tab != SidebarTab::Agents {
            self.sidebar.tab = SidebarTab::Agents;
        }
        cx.notify();
    }

    /// Shows a notice for every agent that just became blocked, each for a few seconds.
    pub(super) fn notify_blocks(&mut self, cx: &mut Context<'_, Self>) {
        for (id, title) in self.blocks.observe(&self.terms) {
            let toast = self.toasts.push(
                text::workspace::blocked_toast(&title),
                Some(text::workspace::BLOCKED_TOAST_DETAIL.get().to_owned()),
                Some(id),
            );
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(toasts::DURATION).await;
                drop(this.update(cx, |this, cx| this.expire_toast(toast, cx)));
            })
            .detach();
        }
    }

    fn expire_toast(&mut self, id: u64, cx: &mut Context<'_, Self>) {
        if self.toasts.dismiss(id) {
            cx.notify();
        }
    }

    fn toast_clicked(&mut self, id: u64, window: &mut Window, cx: &mut Context<'_, Self>) {
        let term = self
            .toasts
            .iter()
            .find(|toast| toast.id == id)
            .and_then(|toast| toast.term);
        let _: bool = self.toasts.dismiss(id);
        if let Some(term) = term {
            self.show_terminal(term, window, cx);
        }
        cx.notify();
    }

    /// Draws the open picker over the workspace.
    pub(super) fn render_picker(&self, cx: &mut Context<'_, Self>) -> Option<AnyElement> {
        let open = self.picker.as_ref()?;
        let rows = self.picker_rows(open, cx);
        let query_empty = open.field.read(cx).text().trim().is_empty();
        let count = rows.iter().filter(|row| row.item().is_some()).count();
        let mut item_index = 0_usize;
        let mut list = div()
            .id("picker-list")
            .flex()
            .flex_col()
            .max_h(px(380.0))
            .overflow_y_scroll()
            .track_scroll(&open.scroll)
            .py_1();
        for row in rows {
            list = list.child(match row {
                Row::Header(text) => header(text),
                Row::Item(item) => {
                    let element = item_row(&item, item_index, item_index == open.selected, cx);
                    item_index += 1;
                    element
                }
            });
        }
        let footer_text = match open.kind {
            PickerKind::Palette if !query_empty => Some(text::workspace::result_count(count)),
            PickerKind::Files if open.files.truncated && count > 0 => {
                Some(text::search::MORE_FILES.get().to_owned())
            }
            _ => None,
        };
        let footer = footer_text.map(|words| {
            div()
                .px_3()
                .py_1()
                .border_t_1()
                .border_color(rgb(theme::LINE))
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .child(SharedString::from(words))
        });
        let panel = div()
            .id("picker")
            .flex()
            .flex_col()
            .w(px(560.0))
            .bg(rgb(theme::MENU))
            .border_1()
            .border_color(rgb(theme::LINE2))
            .rounded_lg()
            .overflow_hidden()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_key_down(cx.listener(Self::picker_key))
            .child(div().p_2().child(open.field.clone()))
            .child(list)
            .children(footer);
        Some(
            div()
                .absolute()
                .inset_0()
                .flex()
                .items_start()
                .justify_center()
                .pt(px(72.0))
                .bg(rgba(0x0000_0066))
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(|this, _, window, cx| this.close_picker(window, cx)),
                )
                .child(panel)
                .into_any_element(),
        )
    }

    /// Draws the notices in the lower right corner, newest at the bottom.
    pub(super) fn render_toasts(&self, cx: &mut Context<'_, Self>) -> Option<AnyElement> {
        let mut stack = div()
            .absolute()
            .right(px(toasts::RIGHT))
            .bottom(px(40.0))
            .flex()
            .flex_col()
            .gap_2()
            .w(px(toasts::WIDTH));
        let mut any = false;
        for toast in self.toasts.iter() {
            any = true;
            stack = stack.child(toast_card(toast, cx));
        }
        any.then(|| stack.into_any_element())
    }
}

fn header(text: String) -> AnyElement {
    div()
        .px_3()
        .pt_2()
        .pb_1()
        .text_xs()
        .text_color(rgb(theme::MUTED2))
        .child(SharedString::from(text))
        .into_any_element()
}

/// Turns character positions into byte ranges of `text` for highlighting.
fn highlights(text: &str, positions: &[usize]) -> Vec<(std::ops::Range<usize>, HighlightStyle)> {
    let style = HighlightStyle {
        color: Some(rgb(theme::AMBER).into()),
        font_weight: Some(FontWeight::SEMIBOLD),
        ..HighlightStyle::default()
    };
    text.char_indices()
        .enumerate()
        .filter(|(index, _)| positions.contains(index))
        .map(|(_, (start, c))| (start..start + c.len_utf8(), style))
        .collect()
}

fn item_row(
    item: &Item,
    index: usize,
    chosen: bool,
    cx: &mut Context<'_, Workspace>,
) -> AnyElement {
    let title = StyledText::new(item.title.clone())
        .with_highlights(highlights(&item.title, &item.positions));
    let badge = item.state.map(|state| {
        let badge = theme::agent_badge(Some(state));
        div()
            .px(px(6.0))
            .rounded_sm()
            .text_xs()
            .bg(rgb(badge.background))
            .text_color(rgb(badge.text))
            .child(crate::agents::state_label(Some(state)))
    });
    div()
        .id(("picker-item", index))
        .flex()
        .items_center()
        .gap_2()
        .mx_1()
        .px_2()
        .h(px(30.0))
        .rounded_md()
        .cursor_pointer()
        .text_sm()
        .text_color(rgb(theme::TEXT2))
        .when(chosen, |row| {
            row.bg(rgb(theme::ACTIVE)).text_color(rgb(theme::TEXT))
        })
        .hover(|row| row.bg(rgb(theme::HOVER)))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .whitespace_nowrap()
                .child(title),
        )
        .children(badge)
        .children(item.engine.map(|letter| {
            div()
                .px_1()
                .rounded_sm()
                .text_xs()
                .bg(rgb(theme::TAG_AMBER))
                .text_color(rgb(theme::ENGINE_CLAUDE))
                .child(letter)
        }))
        .on_click(cx.listener(move |this, _, window, cx| this.pick(Some(index), window, cx)))
        .into_any_element()
}

fn toast_card(toast: &toasts::Toast, cx: &mut Context<'_, Workspace>) -> AnyElement {
    let id = toast.id;
    div()
        .id(SharedString::from(format!("toast-{id}")))
        .flex()
        .items_start()
        .gap_2()
        .p_3()
        .bg(rgb(theme::MENU))
        .border_1()
        .border_color(rgb(theme::AMBER_LINE))
        .rounded_lg()
        .cursor_pointer()
        .child(
            div()
                .mt(px(5.0))
                .size(px(7.0))
                .rounded_full()
                .bg(rgb(theme::RED_TEXT)),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(
                    div()
                        .text_sm()
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(rgb(theme::TEXT))
                        .child(SharedString::from(toast.title.clone())),
                )
                .children(toast.body.clone().map(|body| {
                    div()
                        .text_xs()
                        .text_color(rgb(theme::MUTED))
                        .child(SharedString::from(body))
                })),
        )
        .child(
            div()
                .id(SharedString::from(format!("toast-close-{id}")))
                .px_1()
                .text_color(rgb(theme::MUTED))
                .hover(|close| close.text_color(rgb(theme::TEXT)))
                .child("×")
                .on_click(cx.listener(move |this, _, _, cx| {
                    cx.stop_propagation();
                    if this.toasts.dismiss(id) {
                        cx.notify();
                    }
                })),
        )
        .on_click(cx.listener(move |this, _, window, cx| this.toast_clicked(id, window, cx)))
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use super::highlights;

    #[test]
    fn highlights_cover_whole_characters() {
        let ranges: Vec<_> = highlights("새 공간", &[2, 3])
            .into_iter()
            .map(|(r, _)| r)
            .collect();
        assert_eq!(ranges, [4..7, 7..10]);
    }
}
