//! Drawing of the panel's tab strip and its Files and Tickets tabs.

use gpui::{AnyElement, Context, IntoElement, SharedString, div, prelude::*, px, rgb};
use krill_protocol::bots::WireTicket;

use super::files::Row;
use super::tickets::List;
use super::view::{button, hint, note};
use super::{Load, Panel, Tab};
use crate::files_panel::Marks;
use crate::git_panel;
use crate::terminal_view::mono_family;
use crate::text;
use crate::theme;
use crate::tickets_panel::{self, Group};

/// Indent of one tree level.
const INDENT: f32 = 14.0;

impl Panel {
    /// The Git, Files, Tickets, Search, and Wiki tabs at the top of the panel.
    pub(super) fn render_tabs(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let tab = |id: &'static str, label: &'static str, tab: Tab| {
            let active = self.tab == tab;
            div()
                .id(id)
                .px_2()
                .py_0p5()
                .rounded_md()
                .text_xs()
                .cursor_pointer()
                .text_color(rgb(if active { theme::TEXT } else { theme::MUTED }))
                .when(active, |item| item.bg(rgb(theme::ACTIVE)))
                .hover(|item| item.bg(rgb(theme::HOVER)))
                .child(label)
                .on_click(cx.listener(move |this, _, window, cx| this.pick_tab(tab, window, cx)))
        };
        div()
            .flex()
            .flex_none()
            .gap_1()
            .px_2()
            .py_1()
            .border_b_1()
            .border_color(rgb(theme::LINE))
            .child(tab("panel-tab-git", "Git", Tab::Git))
            .child(tab(
                "panel-tab-files",
                text::panel::TAB_FILES.get(),
                Tab::Files,
            ))
            .child(tab(
                "panel-tab-tickets",
                text::panel::TAB_TICKETS.get(),
                Tab::Tickets,
            ))
            .child(tab(
                "panel-tab-search",
                text::search::TAB_SEARCH.get(),
                Tab::Search,
            ))
            .child(tab("panel-tab-wiki", text::wiki::TAB_WIKI.get(), Tab::Wiki))
            .into_any_element()
    }

    /// Shows `tab`; the Search tab also takes the keys.
    fn pick_tab(&mut self, tab: Tab, window: &mut gpui::Window, cx: &mut Context<'_, Self>) {
        if tab == Tab::Search {
            self.show_search(None, window, cx);
        } else if tab == Tab::Wiki {
            self.show_wiki(window, cx);
        } else {
            self.show_tab(tab, cx);
        }
    }

    /// The last action's result, shown at the top of the Files and Tickets tabs.
    pub(super) fn render_notice(&self) -> Option<AnyElement> {
        let notice = self.notice.as_ref()?;
        let color = if notice.error {
            theme::RED_TEXT
        } else {
            theme::GREEN
        };
        Some(
            div()
                .px_3()
                .py_1()
                .text_xs()
                .text_color(rgb(color))
                .child(notice.text.clone())
                .into_any_element(),
        )
    }

    /// The folder tree of the focused terminal.
    pub(super) fn render_files(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let Some(root) = self.files.root() else {
            return match self.status {
                Load::Loading => hint(text::panel::LOADING_FOLDER.get()),
                _ => hint(text::panel::FILES_IDLE.get()),
            };
        };
        let marks = match &self.status {
            Load::Ready(status) => Marks::of(status, ""),
            _ => Marks::default(),
        };
        let rows: Vec<AnyElement> = self
            .files
            .rows()
            .into_iter()
            .enumerate()
            .map(|(index, row)| file_row(index, row, &marks, cx))
            .collect();
        div()
            .flex()
            .flex_col()
            .child(
                div()
                    .px_3()
                    .py_1()
                    .text_xs()
                    .text_color(rgb(theme::MUTED))
                    .child(root.to_owned()),
            )
            .children(self.render_notice())
            .children(
                self.files
                    .incomplete
                    .then(|| note(text::panel::FILES_UNWATCHED.get())),
            )
            .children(rows)
            .into_any_element()
    }

    /// The ticket list grouped by state, with the form to add one.
    pub(super) fn render_tickets(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let head = div()
            .flex()
            .items_center()
            .px_3()
            .py_1()
            .child(
                div()
                    .flex_1()
                    .text_xs()
                    .text_color(rgb(theme::MUTED))
                    .child(text::panel::TAB_TICKETS.get()),
            )
            .child(
                button("ticket-new", text::panel::NEW_TICKET.get(), theme::BLUE)
                    .on_click(cx.listener(|this, _, window, cx| this.open_ticket_form(window, cx))),
            );
        let list = match &self.tickets.list {
            List::Idle | List::Loading => hint(text::panel::LOADING_TICKETS.get()),
            List::Failed(reason) => div()
                .p_3()
                .flex()
                .flex_col()
                .gap_2()
                .child(
                    div()
                        .text_color(rgb(theme::RED_TEXT))
                        .child(text::panel::tickets_failed(reason)),
                )
                .child(
                    button("ticket-retry", text::panel::RETRY.get(), theme::TEXT3)
                        .on_click(cx.listener(|this, _, _, cx| this.load_tickets(cx))),
                )
                .into_any_element(),
            List::Ready(tickets) if tickets.is_empty() => hint(text::panel::NO_TICKETS.get()),
            List::Ready(tickets) => render_groups(tickets, self.tickets.confirming, cx),
        };
        div()
            .flex()
            .flex_col()
            .child(head)
            .children(self.render_notice())
            .children(self.render_ticket_form(cx))
            .child(list)
            .into_any_element()
    }

    fn render_ticket_form(&self, cx: &mut Context<'_, Self>) -> Option<AnyElement> {
        let form = self.tickets.form.as_ref()?;
        let label = if form.sending {
            text::panel::CREATING.get()
        } else {
            text::panel::CREATE.get()
        };
        Some(
            div()
                .mx_3()
                .my_1()
                .p_2()
                .flex()
                .flex_col()
                .gap_1()
                .rounded_md()
                .border_1()
                .border_color(rgb(theme::LINE2))
                .bg(rgb(theme::SURFACE))
                .child(form.title.clone())
                .child(form.body.clone())
                .child(
                    div()
                        .flex()
                        .gap_1()
                        .child(
                            button("ticket-create", label, theme::BLUE)
                                .on_click(cx.listener(|this, _, _, cx| this.create_ticket(cx))),
                        )
                        .child(
                            button("ticket-cancel", text::panel::CANCEL.get(), theme::MUTED)
                                .on_click(cx.listener(|this, _, _, cx| this.close_ticket_form(cx))),
                        ),
                )
                .into_any_element(),
        )
    }
}

fn file_row(index: usize, row: Row, marks: &Marks, cx: &mut Context<'_, Panel>) -> AnyElement {
    let indent =
        |depth: usize| px(12.0 + INDENT * f32::from(u16::try_from(depth).unwrap_or(u16::MAX)));
    match row {
        Row::Entry {
            path,
            name,
            dir,
            open,
            depth,
        } => {
            let (icon, letter, changed) = if dir {
                (if open { "▾" } else { "▸" }, None, marks.inside(&path))
            } else {
                (" ", marks.letter(&path), false)
            };
            let color = letter.map_or(
                if changed { theme::AMBER } else { theme::TEXT2 },
                git_panel::letter_color,
            );
            div()
                .id(("file-row", index))
                .flex()
                .items_center()
                .gap_1()
                .pl(indent(depth))
                .pr_3()
                .py_0p5()
                .cursor_pointer()
                .hover(|item| item.bg(rgb(theme::HOVER)))
                .child(div().w(px(10.0)).text_color(rgb(theme::MUTED)).child(icon))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_color(rgb(color))
                        .child(name),
                )
                .children(letter.map(|letter| {
                    div()
                        .font_family(mono_family())
                        .text_xs()
                        .text_color(rgb(git_panel::letter_color(letter)))
                        .child(SharedString::from(letter.to_string()))
                }))
                .on_click(cx.listener(move |this, _, _, cx| {
                    if dir {
                        this.toggle_dir(path.clone(), cx);
                    } else {
                        this.open_file(&path, cx);
                    }
                }))
                .into_any_element()
        }
        Row::More { dir, depth } => div()
            .pl(indent(depth))
            .child(
                button(
                    ("file-more", index),
                    text::panel::SHOW_MORE.get(),
                    theme::BLUE,
                )
                .on_click(cx.listener(move |this, _, _, cx| this.list_dir(dir.clone(), true, cx))),
            )
            .into_any_element(),
        Row::Loading { depth } => div()
            .pl(indent(depth))
            .py_0p5()
            .text_xs()
            .text_color(rgb(theme::MUTED))
            .child(text::panel::LOADING.get())
            .into_any_element(),
        Row::Failed { reason, depth } => div()
            .pl(indent(depth))
            .py_0p5()
            .text_xs()
            .text_color(rgb(theme::RED_TEXT))
            .child(text::panel::load_failed(reason))
            .into_any_element(),
    }
}

fn render_groups(
    tickets: &[WireTicket],
    confirming: Option<i64>,
    cx: &mut Context<'_, Panel>,
) -> AnyElement {
    div()
        .flex()
        .flex_col()
        .children(
            tickets_panel::groups(tickets)
                .into_iter()
                .map(|(group, members)| {
                    div()
                        .flex()
                        .flex_col()
                        .child(
                            div()
                                .px_3()
                                .pt_2()
                                .pb_1()
                                .text_xs()
                                .text_color(rgb(group_color(group)))
                                .child(format!("{} {}", group.label(), members.len())),
                        )
                        .children(
                            members
                                .into_iter()
                                .map(|ticket| ticket_row(ticket, confirming, cx)),
                        )
                }),
        )
        .into_any_element()
}

const fn group_color(group: Group) -> u32 {
    match group {
        Group::Working => theme::BLUE,
        Group::Todo => theme::TEXT3,
        Group::Blocked => theme::AMBER,
        Group::Closed => theme::MUTED,
    }
}

fn ticket_row(
    ticket: &WireTicket,
    confirming: Option<i64>,
    cx: &mut Context<'_, Panel>,
) -> AnyElement {
    let id = ticket.id;
    let confirm = (tickets_panel::can_confirm(ticket) && confirming != Some(id)).then(|| {
        button(
            ("ticket-confirm", id.unsigned_abs()),
            text::panel::CONFIRM.get(),
            theme::BLUE,
        )
        .on_click(cx.listener(move |this, _, _, cx| this.confirm_ticket(id, cx)))
    });
    let mut meta = Vec::new();
    if let Some(assignee) = &ticket.assignee {
        meta.push(assignee.clone());
    }
    if let Some(note) = tickets_panel::cancelled_note(ticket) {
        meta.push(note.to_owned());
    }
    div()
        .flex()
        .flex_col()
        .px_3()
        .py_1()
        .child(
            div()
                .flex()
                .items_center()
                .gap_2()
                .child(
                    div()
                        .font_family(mono_family())
                        .text_xs()
                        .text_color(rgb(theme::MUTED))
                        .child(format!("#{}", ticket.id)),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_color(rgb(theme::TEXT2))
                        .child(ticket.title.clone()),
                )
                .children(
                    tickets_panel::priority_badge(ticket.priority)
                        .map(|(label, color)| div().text_xs().text_color(rgb(color)).child(label)),
                )
                .children(
                    tickets_panel::evidence_badge(ticket)
                        .map(|(label, color)| div().text_xs().text_color(rgb(color)).child(label)),
                )
                .children(confirm),
        )
        .children((!meta.is_empty()).then(|| {
            div()
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .child(meta.join(" · "))
        }))
        .children(ticket.blocked_reason.as_ref().map(|reason| {
            div()
                .text_xs()
                .text_color(rgb(theme::AMBER))
                .child(reason.clone())
        }))
        .into_any_element()
}
