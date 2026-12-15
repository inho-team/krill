//! Drawing of the language server parts of the [`FileView`]: popovers, the
//! diagnostics list, the header counts, and the missing-server line.
//!
//! Popovers float over the window next to the text they are about and move to
//! the other side when they do not fit. They are drawn only while open.

use gpui::{
    Anchor, AnyElement, Bounds, Context, Div, FontWeight, Pixels, SharedString, Stateful, Window,
    anchored, deferred, div, point, prelude::*, px, rgb, size,
};
use krill_editor::lsp::diagnostics::Severity;

use super::super::buffer::Pos;
use super::super::find::Jump;
use super::super::notices::{self, OnClick};
use super::super::{FileView, LIST_PAD, State, lines, shape};
use super::server::Availability;
use super::{complete, diags, hover, severity_color};
use crate::file_tabs;
use crate::terminal_view::mono_family;
use crate::text;
use crate::theme;

/// Widest a popover grows.
const POPUP_WIDTH: f32 = 560.0;
/// Tallest a hover popover grows before it scrolls.
const HOVER_HEIGHT: f32 = 320.0;
/// Height of one completion or chooser row.
const ROW_HEIGHT: f32 = 22.0;
/// Lines of a candidate's documentation shown under the completion list.
const DOC_LINES: usize = 6;

impl FileView {
    /// Window bounds of the text from `start` to `end` on one line, to place a popover by.
    fn text_bounds(&self, window: &Window, start: Pos, end: Pos) -> Option<Bounds<Pixels>> {
        let State::Ready(doc) = &self.state else {
            return None;
        };
        let (origin, offset) = {
            let state = self.scroll.0.borrow();
            (
                state.base_handle.bounds().origin,
                state.base_handle.offset(),
            )
        };
        let source = doc.line(start.line);
        let drawn = lines::paint_line(source, &[]).text;
        let shaped = shape(window, drawn, px(self.font_size));
        let left = shaped.x_for_index(lines::drawn_col(source, start.col));
        let right = shaped.x_for_index(lines::drawn_col(source, end.col.max(start.col)));
        let line_height = self.line_height();
        let top = px(lines::line_top(start.line, f32::from(line_height)) + LIST_PAD);
        Some(Bounds::new(
            point(
                origin.x + offset.x + self.geometry.gutter + left,
                origin.y + offset.y + top,
            ),
            size((right - left).max(self.geometry.char_width), line_height),
        ))
    }

    /// The open popovers: hover, completion, and the definition chooser.
    pub(in crate::file_view) fn render_popups(
        &self,
        window: &Window,
        cx: &mut Context<'_, Self>,
    ) -> Vec<AnyElement> {
        let mut popups = Vec::with_capacity(1);
        if let Some(card) = &self.intel.hover
            && let Some(bounds) = self.text_bounds(window, card.word.0, card.word.1)
        {
            popups.push(float(bounds, hover_card(card)));
        }
        if let (Some(session), State::Ready(doc)) = (&self.intel.completion, &self.state) {
            let caret = doc.editing.selection().head;
            let start = Pos::new(session.line, session.word_start);
            if let Some(bounds) = self.text_bounds(window, start, caret) {
                popups.push(float(bounds, completion_list(session, cx)));
            }
        }
        if let (Some(choices), State::Ready(doc)) = (&self.intel.choices, &self.state) {
            let caret = doc.editing.selection().head;
            if let Some(bounds) = self.text_bounds(window, caret, caret) {
                popups.push(float(bounds, chooser(choices, cx)));
            }
        }
        popups
    }

    /// The header's error and warning counts, which open the diagnostics list.
    pub(in crate::file_view) fn problem_counts(
        &self,
        cx: &mut Context<'_, Self>,
    ) -> Option<AnyElement> {
        if self.intel.diagnostics.is_empty() {
            return None;
        }
        let (errors, warnings) = diags::counts(&self.intel.diagnostics);
        let color = if errors > 0 {
            theme::RED_TEXT
        } else if warnings > 0 {
            theme::AMBER
        } else {
            theme::MUTED
        };
        Some(
            div()
                .id("lsp-problem-count")
                .flex_none()
                .px_2()
                .rounded_sm()
                .cursor_pointer()
                .text_color(rgb(color))
                .when(self.intel.list_open, |count| count.bg(rgb(theme::ACTIVE)))
                .hover(|count| count.bg(rgb(theme::HOVER)))
                .child(SharedString::from(text::editor::problem_counts(
                    errors,
                    warnings,
                    self.intel.diagnostics.len(),
                )))
                .on_click(cx.listener(|this, _, _, cx| this.toggle_problems(cx)))
                .into_any_element(),
        )
    }

    /// The header note, such as that no definition was found.
    pub(in crate::file_view) fn lsp_note(&self) -> Option<AnyElement> {
        self.intel.note.as_ref().map(|note| {
            div()
                .flex_none()
                .text_color(rgb(theme::AMBER))
                .child(SharedString::from(note.clone()))
                .into_any_element()
        })
    }

    /// The diagnostics list under the header, while it is open.
    pub(in crate::file_view) fn render_problems(
        &self,
        cx: &mut Context<'_, Self>,
    ) -> Option<AnyElement> {
        let items = &self.intel.diagnostics;
        if !self.intel.list_open || items.is_empty() {
            return None;
        }
        let rows = items
            .iter()
            .take(diags::LIST_ROWS)
            .enumerate()
            .map(|(index, item)| {
                let start = item.range.start;
                let end = if item.range.end.line == start.line {
                    item.range.end.character
                } else {
                    start.character
                };
                let jump = Jump {
                    line: start.line,
                    start: start.character,
                    end,
                };
                let message = item.message.lines().next().unwrap_or_default().to_owned();
                div()
                    .id(("lsp-problem", index))
                    .flex()
                    .items_center()
                    .gap_2()
                    .px_3()
                    .cursor_pointer()
                    .hover(|row| row.bg(rgb(theme::HOVER)))
                    .child(dot(severity_color(item.severity)))
                    .child(
                        div()
                            .flex_none()
                            .min_w(px(56.0))
                            .text_color(rgb(theme::MUTED))
                            .child(SharedString::from(format!(
                                "{}:{}",
                                start.line + 1,
                                start.character + 1
                            ))),
                    )
                    .child(div().flex_1().min_w_0().truncate().child(message))
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.jump(jump, cx);
                        this.focus(window, cx);
                    }))
            });
        let more = items.len().saturating_sub(diags::LIST_ROWS);
        Some(
            div()
                .id("lsp-problems")
                .flex()
                .flex_col()
                .flex_none()
                .max_h(px(180.0))
                .overflow_y_scroll()
                .py_1()
                .border_b_1()
                .border_color(rgb(theme::LINE))
                .text_xs()
                .text_color(rgb(theme::TEXT3))
                .children(rows)
                .children((more > 0).then(|| {
                    div()
                        .px_3()
                        .text_color(rgb(theme::MUTED))
                        .child(text::editor::more_problems(more))
                }))
                .into_any_element(),
        )
    }

    /// The line saying the language has no server or its server failed, until closed.
    pub(in crate::file_view) fn lsp_notice(
        &self,
        cx: &mut Context<'_, Self>,
    ) -> Option<AnyElement> {
        if self.intel.notice_closed {
            return None;
        }
        let lang = self.intel.lang?.server_lang().id();
        let words = match &self.intel.availability {
            Availability::NotInstalled { install } => text::editor::lsp_missing(lang, install),
            Availability::Failed(reason) => text::editor::lsp_failed(lang, reason),
            Availability::Unknown | Availability::Ready => return None,
        };
        let close: OnClick = |this, _, _, cx| this.close_lsp_notice(cx);
        Some(notices::line(
            words,
            false,
            vec![notices::button(
                "lsp-notice-close",
                text::editor::CLOSE_NOTICE.get(),
                close,
                cx,
            )],
        ))
    }
}

/// Floats `popup` below `target`, or above it when there is no room below.
fn float(target: Bounds<Pixels>, popup: impl IntoElement) -> AnyElement {
    deferred(
        anchored()
            .attach(target, Anchor::BottomLeft)
            .offset(point(px(0.0), px(2.0)))
            .child(popup),
    )
    .with_priority(2)
    .into_any_element()
}

fn popup_box(id: &'static str) -> Stateful<Div> {
    div()
        .id(id)
        .occlude()
        .flex()
        .flex_col()
        .max_w(px(POPUP_WIDTH))
        .rounded_md()
        .border_1()
        .border_color(rgb(theme::LINE2))
        .bg(rgb(theme::MENU))
        .text_xs()
        .text_color(rgb(theme::TEXT3))
}

fn dot(color: u32) -> Div {
    div()
        .flex_none()
        .size(px(6.0))
        .rounded_full()
        .bg(rgb(color))
}

fn severity_label(severity: Severity) -> &'static str {
    match severity {
        Severity::Error => text::editor::ERROR.get(),
        Severity::Warning => text::editor::WARNING.get(),
        Severity::Information => text::editor::INFORMATION.get(),
        Severity::Hint => text::editor::HINT.get(),
    }
}

/// The hover popover: diagnostics at the place first, then the server's text.
fn hover_card(card: &super::Card) -> Stateful<Div> {
    let problems = card.problems.iter().map(|(severity, message)| {
        div()
            .flex()
            .gap_2()
            .child(
                div()
                    .flex_none()
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(rgb(severity_color(*severity)))
                    .child(severity_label(*severity)),
            )
            .child(div().min_w_0().child(SharedString::from(message.clone())))
    });
    let separator = (!card.problems.is_empty() && !card.lines.is_empty())
        .then(|| div().h(px(1.0)).my_1().bg(rgb(theme::LINE2)));
    popup_box("lsp-hover")
        .max_h(px(HOVER_HEIGHT))
        .overflow_y_scroll()
        .px_3()
        .py_2()
        .gap_0p5()
        .children(problems)
        .children(separator)
        .children(card.lines.iter().map(hover_line))
}

fn hover_line(line: &hover::Line) -> Div {
    let row = div()
        .min_h(px(14.0))
        .child(SharedString::from(line.text.clone()));
    if line.code {
        row.font_family(mono_family())
            .whitespace_nowrap()
            .text_color(rgb(theme::CODE))
    } else {
        row
    }
}

/// Width of the completion kind column, wide enough for the longest short label.
const KIND_WIDTH: f32 = 44.0;

/// Short label for an LSP completion kind name, as other editors show it.
fn kind_label(kind: &str) -> &'static str {
    match kind {
        "method" | "function" => "fn",
        "constructor" => "new",
        "field" => "field",
        "variable" => "var",
        "class" => "class",
        "interface" => "iface",
        "module" => "mod",
        "property" => "prop",
        "value" => "value",
        "enum" => "enum",
        "enumMember" => "member",
        "keyword" => "kw",
        "snippet" => "snip",
        "file" => "file",
        "folder" => "dir",
        "reference" => "ref",
        "constant" => "const",
        "struct" => "struct",
        "event" => "event",
        "operator" => "op",
        "typeParameter" => "type",
        "unit" => "unit",
        "color" => "color",
        "text" => "text",
        _ => "",
    }
}

/// The completion list near the caret, with the selected candidate's details under it.
fn completion_list(session: &complete::Session, cx: &mut Context<'_, FileView>) -> Stateful<Div> {
    let selected = session.selected();
    let rows = session.window().filter_map(|row| {
        let item = session.item(row)?;
        let kind = kind_label(item.kind.as_deref().unwrap_or_default());
        Some(
            div()
                .id(("lsp-completion", row))
                .flex()
                .items_center()
                .gap_2()
                .px_2()
                .h(px(ROW_HEIGHT))
                .cursor_pointer()
                .when(row == selected, |row| row.bg(rgb(theme::ACTIVE)))
                .hover(|row| row.bg(rgb(theme::HOVER)))
                .child(
                    div()
                        .flex_none()
                        .w(px(KIND_WIDTH))
                        .text_color(rgb(theme::MUTED2))
                        .child(kind),
                )
                .child(
                    div()
                        .flex_none()
                        .font_family(mono_family())
                        .text_color(rgb(theme::TEXT))
                        .child(SharedString::from(item.label.clone())),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_color(rgb(theme::MUTED))
                        .child(SharedString::from(item.detail.clone().unwrap_or_default())),
                )
                .on_click(cx.listener(move |this, _, window, cx| this.accept_row(row, window, cx))),
        )
    });
    let details = session.item(selected).and_then(|item| {
        let lines = hover::lines(item.documentation.as_deref()?);
        (!lines.is_empty()).then(|| {
            div()
                .flex()
                .flex_col()
                .px_2()
                .py_1()
                .border_t_1()
                .border_color(rgb(theme::LINE2))
                .children(lines.iter().take(DOC_LINES).map(hover_line))
        })
    });
    popup_box("lsp-completion")
        .min_w(px(320.0))
        .py_1()
        .children(rows)
        .children(details)
}

/// The chooser of several definition targets.
fn chooser(choices: &super::Choices, cx: &mut Context<'_, FileView>) -> Stateful<Div> {
    let rows = choices.targets.iter().enumerate().map(|(row, target)| {
        let place = format!(
            "{}:{}",
            file_tabs::title(&target.path),
            target.jump.line + 1
        );
        div()
            .id(("lsp-target", row))
            .flex()
            .items_center()
            .gap_2()
            .px_2()
            .h(px(ROW_HEIGHT))
            .cursor_pointer()
            .when(row == choices.selected, |row| row.bg(rgb(theme::ACTIVE)))
            .hover(|row| row.bg(rgb(theme::HOVER)))
            .child(
                div()
                    .flex_none()
                    .text_color(rgb(theme::TEXT))
                    .child(SharedString::from(place)),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(rgb(theme::MUTED))
                    .child(SharedString::from(target.path.clone())),
            )
            .on_click(cx.listener(move |this, _, window, cx| {
                this.choose_target(row, cx);
                this.focus(window, cx);
            }))
    });
    popup_box("lsp-targets")
        .min_w(px(320.0))
        .max_h(px(ROW_HEIGHT * 12.0))
        .overflow_y_scroll()
        .py_1()
        .child(
            div()
                .px_2()
                .pb_1()
                .text_color(rgb(theme::MUTED))
                .child(text::editor::CHOOSE_DEFINITION.get()),
        )
        .children(rows)
}

#[cfg(test)]
mod tests {
    #[test]
    fn 완성_종류는_짧은_이름으로_보인다() {
        assert_eq!(super::kind_label("function"), "fn");
        assert_eq!(super::kind_label("variable"), "var");
        assert_eq!(super::kind_label("class"), "class");
        assert_eq!(super::kind_label("unknown"), "");
    }
}
