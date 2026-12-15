//! The Search tab of the panel: project text search with streamed results.
//!
//! Matches arrive as `search_hits` events on the panel's own event subscription,
//! which is open while the panel is, so no subscription is added for search. The
//! tab is made the first time it is shown and dropped with the panel; a search
//! still running then is cancelled.

use std::ops::Range;
use std::sync::Arc;
use std::time::Duration;

use gpui::{
    AnyElement, Context, Entity, FontWeight, HighlightStyle, SharedString, StyledText,
    Subscription, UniformListScrollHandle, Window, div, prelude::*, px, rgb, uniform_list,
};
use krill_client::layout::new_request_id;
use krill_client::{Client, ClientError};
use krill_protocol::api::Empty;
use krill_protocol::editor::{SEARCH_CANCEL, SEARCH_TEXT, SearchCancelParams, SearchStarted};

use super::view::button;
use super::{Load, Panel, PanelEvent, Tab};
use crate::file_view::{Jump, refill};
use crate::search_panel::{
    self, DEBOUNCE, FileHits, Hit, Options, Phase, Row, TextSearch, search_error,
};
use crate::terminal_view::mono_family;
use crate::text;
use crate::text_field::{FieldEvent, TextField};
use crate::theme;

/// Height of one result row, in pixels.
const ROW_HEIGHT: f32 = 22.0;

/// What a search ran for, to tell real changes from cursor moves in the field.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct Asked {
    query: String,
    root: Option<String>,
    options: Options,
}

/// The Search tab's state.
pub(super) struct SearchTab {
    field: Entity<TextField>,
    options: Options,
    model: TextSearch,
    asked: Asked,
    scroll: UniformListScrollHandle,
    /// Field events and edits; dropping them with the tab ends them.
    _subscriptions: [Subscription; 2],
}

impl SearchTab {
    /// The search to cancel when the panel goes away.
    pub(super) fn stop(&mut self) -> Option<u64> {
        self.model.stop()
    }
}

impl Panel {
    /// Shows the Search tab with its field focused, filled with `prefill` when given.
    pub fn show_search(
        &mut self,
        prefill: Option<&str>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.show_tab(Tab::Search, cx);
        let field = self.ensure_search(cx);
        field.update(cx, |field, cx| refill(field, prefill, window, cx));
    }

    /// Makes the Search tab's state the first time it is needed.
    pub(super) fn ensure_search(&mut self, cx: &mut Context<'_, Self>) -> Entity<TextField> {
        if let Some(search) = &self.search {
            return search.field.clone();
        }
        let field = cx.new(|cx| {
            TextField::new("", cx)
                .with_placeholder(text::search::QUERY_PLACEHOLDER.get().to_owned())
        });
        let events = cx.subscribe(&field, |this, _, event: &FieldEvent, cx| match event {
            FieldEvent::Submit(_) => this.search_changed(true, cx),
            FieldEvent::Cancel => this.stop_search(cx),
        });
        let edits = cx.observe(&field, |this, _, cx| this.search_changed(false, cx));
        self.search = Some(SearchTab {
            field: field.clone(),
            options: Options::default(),
            model: TextSearch::default(),
            asked: Asked::default(),
            scroll: UniformListScrollHandle::new(),
            _subscriptions: [events, edits],
        });
        field
    }

    /// The folder searched: the shown worktree, else the focused terminal's folder.
    ///
    /// While the status of a new folder loads, the folder of the last search stays.
    fn search_root(&self) -> Option<String> {
        match &self.status {
            Load::Ready(status) => Some(status.root.clone()),
            Load::Outside | Load::Failed(_) => self.cwd.clone(),
            Load::Idle => None,
            Load::Loading => self.search.as_ref().and_then(|tab| tab.asked.root.clone()),
        }
    }

    /// Starts a new search when the query, options, or folder changed, or when `now` is set.
    ///
    /// A new search waits for a pause in typing unless `now` is set; the one running
    /// is cancelled at once.
    pub(super) fn search_changed(&mut self, now: bool, cx: &mut Context<'_, Self>) {
        let root = self.search_root();
        let Some(tab) = self.search.as_mut() else {
            return;
        };
        let asked = Asked {
            query: tab.field.read(cx).text().to_owned(),
            root,
            options: tab.options,
        };
        if !now && asked == tab.asked {
            return;
        }
        let ready = !asked.query.is_empty() && asked.root.is_some();
        tab.asked = asked;
        let (generation, cancel) = tab.model.restart(ready);
        tab.scroll.scroll_to_item(0, gpui::ScrollStrategy::Top);
        self.cancel_search(cancel, cx);
        if ready {
            let pause = if now { Duration::ZERO } else { DEBOUNCE };
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(pause).await;
                drop(this.update(cx, |this, cx| this.start_search(generation, cx)));
            })
            .detach();
        }
        cx.notify();
    }

    /// Sends `search.text` for `generation` unless a newer query replaced it.
    fn start_search(&mut self, generation: u64, cx: &mut Context<'_, Self>) {
        let subscribed = self.lines.is_some();
        let Some(tab) = self.search.as_mut() else {
            return;
        };
        if !tab.model.send(generation) {
            return;
        }
        let Some(root) = tab.asked.root.clone() else {
            return;
        };
        if !subscribed {
            let reason = text::search::NO_EVENTS.get().to_owned();
            let _none = tab.model.started(generation, Err(reason));
            cx.notify();
            return;
        }
        // A random id cannot repeat one this connection used before.
        let request_id = new_request_id()
            .unwrap_or_else(|_| format!("desktop-search-{}-{generation}", std::process::id()));
        let params = search_panel::params(&root, &tab.asked.query, tab.options, request_id);
        self.call(
            SEARCH_TEXT,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<SearchStarted, ClientError>, cx| {
                let answer = result
                    .map(|started| started.id)
                    .map_err(|error| search_error(&error));
                let stale = this
                    .search
                    .as_mut()
                    .and_then(|tab| tab.model.started(generation, answer));
                this.cancel_search(stale, cx);
                cx.notify();
            },
        );
        cx.notify();
    }

    /// Stops the running search, keeping what it found.
    fn stop_search(&mut self, cx: &mut Context<'_, Self>) {
        let cancel = self.search.as_mut().and_then(SearchTab::stop);
        self.cancel_search(cancel, cx);
        cx.notify();
    }

    /// Asks the daemon to stop search `id`; a search that already ended has nothing to stop.
    fn cancel_search(&self, id: Option<u64>, cx: &Context<'_, Self>) {
        let Some(id) = id else {
            return;
        };
        let client = Arc::clone(&self.client);
        cx.background_executor()
            .spawn(async move { cancel(&client, id) })
            .detach();
    }

    /// Takes a batch of matches from the subscription.
    pub(super) fn search_hits(&mut self, id: u64, batch: search_panel::Batch) -> bool {
        self.search
            .as_mut()
            .is_some_and(|tab| tab.model.accept(id, batch))
    }

    /// Stops a search whose events were lost; its results would have holes.
    pub(super) fn search_missed(&mut self, cx: &Context<'_, Self>) {
        let cancel = self.search.as_mut().and_then(|tab| tab.model.missed());
        self.cancel_search(cancel, cx);
    }

    fn toggle_option(&mut self, pick: fn(&mut Options) -> &mut bool, cx: &mut Context<'_, Self>) {
        if let Some(tab) = self.search.as_mut() {
            let option = pick(&mut tab.options);
            *option = !*option;
        }
        self.search_changed(false, cx);
    }

    /// Draws the Search tab: the field with its options, the state line, and the results.
    pub(super) fn render_search(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let Some(tab) = &self.search else {
            return super::view::hint(text::search::SEARCH_HINT.get());
        };
        let option = |id: &'static str, label: &'static str, on: bool| {
            button(id, label, if on { theme::TEXT } else { theme::MUTED2 })
                .font_family(mono_family())
                .when(on, |button| button.bg(rgb(theme::ACTIVE)))
        };
        let head =
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap_1()
                .px_2()
                .py_1()
                .child(div().flex_1().min_w_0().child(tab.field.clone()))
                .child(option("search-case", "Aa", tab.options.case).on_click(
                    cx.listener(|this, _, _, cx| this.toggle_option(|o| &mut o.case, cx)),
                ))
                .child(option("search-word", "ab", tab.options.word).on_click(
                    cx.listener(|this, _, _, cx| this.toggle_option(|o| &mut o.word, cx)),
                ))
                .child(option("search-regex", ".*", tab.options.regex).on_click(
                    cx.listener(|this, _, _, cx| this.toggle_option(|o| &mut o.regex, cx)),
                ));
        let count = tab.model.row_count();
        div()
            .flex()
            .flex_col()
            .size_full()
            .min_h_0()
            .child(head)
            .children(tab.asked.root.as_ref().map(|root| {
                div()
                    .px_3()
                    .text_xs()
                    .text_color(rgb(theme::MUTED2))
                    .truncate()
                    .child(root.clone())
            }))
            .children(status_lines(tab))
            .child(
                uniform_list(
                    "search-results",
                    count,
                    cx.processor(|this, range: Range<usize>, _window, cx| {
                        this.search_rows(range, cx)
                    }),
                )
                .track_scroll(&tab.scroll)
                .flex_1()
                .min_h_0(),
            )
            .into_any_element()
    }

    /// Draws result rows `range`.
    fn search_rows(&self, range: Range<usize>, cx: &mut Context<'_, Self>) -> Vec<AnyElement> {
        let Some(tab) = &self.search else {
            return Vec::new();
        };
        let root = tab.asked.root.as_deref().unwrap_or_default();
        let first = range.start;
        tab.model
            .rows(range)
            .into_iter()
            .enumerate()
            .map(|(offset, row)| match row {
                Row::File(file) => file_row(root, file),
                Row::Hit(file, hit) => hit_row(first + offset, file, hit, cx),
            })
            .collect()
    }
}

/// The summary, hints, and warnings above the results.
fn status_lines(tab: &SearchTab) -> Vec<AnyElement> {
    let model = &tab.model;
    let line = |words: String, color: u32| {
        div()
            .px_3()
            .py_0p5()
            .text_xs()
            .text_color(rgb(color))
            .child(words)
            .into_any_element()
    };
    let mut lines = Vec::with_capacity(3);
    match model.phase() {
        Phase::Idle if tab.asked.root.is_none() => {
            lines.push(line(text::search::NO_ROOT.get().to_owned(), theme::MUTED));
        }
        Phase::Idle => lines.push(line(
            text::search::SEARCH_HINT.get().to_owned(),
            theme::MUTED,
        )),
        Phase::Failed(reason) => lines.push(line(reason.clone(), theme::RED_TEXT)),
        Phase::Finished if model.count() == 0 && !model.was_missed() => {
            lines.push(line(
                text::search::NO_RESULTS.get().to_owned(),
                theme::MUTED,
            ));
        }
        Phase::Waiting | Phase::Starting if model.count() == 0 => {
            lines.push(line(text::search::SEARCHING.get().to_owned(), theme::MUTED));
        }
        _ => lines.push(line(
            text::search::summary(model.count(), model.file_count(), model.busy()),
            theme::MUTED,
        )),
    }
    let warn = theme::AMBER;
    if model.was_missed() {
        lines.push(line(text::search::MISSED.get().to_owned(), warn));
    }
    if model.truncated() {
        lines.push(line(text::search::TRUNCATED.get().to_owned(), warn));
    }
    lines.extend(end_lines(tab).into_iter().map(|words| line(words, warn)));
    lines
}

/// Warnings from how the search ended.
fn end_lines(tab: &SearchTab) -> Vec<String> {
    let model = &tab.model;
    let mut words = Vec::new();
    let Some(end) = model.end() else {
        return words;
    };
    match end.status {
        krill_protocol::editor::SearchEndStatus::TimedOut => {
            words.push(text::search::TIMED_OUT.get().to_owned());
        }
        krill_protocol::editor::SearchEndStatus::Failed => {
            let reason = end.reason.clone().unwrap_or_default();
            words.push(text::search::search_failed(reason));
        }
        _ if model.incomplete() && !model.was_missed() => {
            words.push(text::search::INCOMPLETE.get().to_owned());
        }
        _ => {}
    }
    let skipped = &end.skipped;
    if skipped.too_large > 0 || skipped.binary > 0 {
        words.push(text::search::skipped(skipped.too_large, skipped.binary));
    }
    words
}

fn file_row(root: &str, file: &FileHits) -> AnyElement {
    div()
        .flex()
        .items_center()
        .gap_2()
        .h(px(ROW_HEIGHT))
        .px_3()
        .text_xs()
        .text_color(rgb(theme::TEXT2))
        .font_weight(FontWeight::SEMIBOLD)
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .child(search_panel::relative(root, &file.path).to_owned()),
        )
        .child(
            div()
                .flex_none()
                .text_color(rgb(theme::MUTED))
                .child(file.hits.len().to_string()),
        )
        .into_any_element()
}

fn hit_row(index: usize, file: &FileHits, hit: &Hit, cx: &mut Context<'_, Panel>) -> AnyElement {
    let (preview, range) = search_panel::preview_match(hit);
    let style = HighlightStyle {
        background_color: Some(rgb(theme::AMBER_LINE).into()),
        color: Some(rgb(theme::TEXT).into()),
        ..HighlightStyle::default()
    };
    let highlights = (!range.is_empty() && preview.get(range.clone()).is_some())
        .then_some((range, style))
        .into_iter()
        .collect::<Vec<_>>();
    let path = file.path.clone();
    let jump = Jump {
        line: hit.line,
        start: hit.character,
        end: hit.end_character,
    };
    div()
        .id(("search-hit", index))
        .flex()
        .items_center()
        .gap_2()
        .h(px(ROW_HEIGHT))
        .pl(px(20.0))
        .pr_3()
        .text_xs()
        .cursor_pointer()
        .hover(|row| row.bg(rgb(theme::HOVER)))
        .child(
            div()
                .flex_none()
                .min_w(px(32.0))
                .text_color(rgb(theme::MUTED2))
                .child((hit.line + 1).to_string()),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .whitespace_nowrap()
                .font_family(mono_family())
                .text_color(rgb(theme::CODE))
                .child(
                    StyledText::new(SharedString::from(preview.to_owned()))
                        .with_highlights(highlights),
                ),
        )
        .on_click(cx.listener(move |_, _, _, cx| {
            cx.emit(PanelEvent::OpenAt {
                path: path.clone(),
                jump,
            });
        }))
        .into_any_element()
}

/// Sends `search.cancel` for `id`; a failure means nothing is left to stop.
pub(super) fn cancel(client: &Client, id: u64) {
    drop(client.call_with_timeout::<_, Empty>(
        SEARCH_CANCEL,
        &SearchCancelParams { id },
        super::OPEN_TIMEOUT,
    ));
}
