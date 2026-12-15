//! The Inbox in a centre tab: the item list on the left, the chosen item's
//! detail and review on the right.
//!
//! The view reads the list when it is made, on refresh, and when the workspace
//! hands it Inbox events from the watch subscription; nothing redraws on a
//! timer. One view serves every space on a connection and is dropped when the
//! last Inbox tab closes or the connection changes. Lists, bodies, and diffs
//! are capped by the [`crate::inbox`] model.

mod batch;
mod decision;
mod list;
mod memory;
mod summary;

use std::sync::Arc;
use std::time::Duration;

use gpui::{
    AnyElement, Context, FontWeight, IntoElement, Render, SharedString, Stateful,
    UniformListScrollHandle, Window, div, prelude::*, px, rgb,
};
use krill_client::{Client, ClientError};
use krill_protocol::bots::{INBOX_LIST, INBOX_SHOW};
use serde_json::Value;

use crate::inbox::{self, Detail, Item, Listed, Signal};
use crate::{agents, text, theme};

/// How long one Inbox call may take.
const CALL_TIMEOUT: Duration = Duration::from_secs(20);
/// Width of the item list.
const LIST_WIDTH: f32 = 320.0;
/// Widest the detail runs, so lines stay readable in a wide window.
const MAX_DETAIL_WIDTH: f32 = 820.0;

/// The item list as last read.
#[derive(Default)]
struct ListState {
    /// Items of the last good read; kept while a new read runs.
    listed: Option<Listed>,
    /// Why the last read failed.
    error: Option<String>,
    /// Whether a read runs.
    loading: bool,
    /// Bumped on every read, so the answer of an older one is dropped.
    run: u64,
}

/// A write that runs, and whether the review is read again once it is answered.
#[derive(Default)]
struct Sending {
    /// Whether the request runs.
    running: bool,
    /// An Inbox event came while it ran, so the review is read once the answer is in.
    refresh: bool,
}

/// The review on the right, by kind.
enum Review {
    Summary(summary::Summary),
    Batch(Box<batch::BatchReview>),
    Memory(Box<memory::MemoryReview>),
    Decision(Box<decision::DecisionReview>),
}

/// The item on the right.
struct Open {
    /// The item; `None` for a batch opened from the wiki panel before its item is known.
    item: Option<Item>,
    /// What the detail shows, to notice when a reread changes it.
    detail: Detail,
    /// Identifies this opening, so replies about an older one are dropped.
    run: u64,
    review: Review,
}

/// The Inbox tab's view.
pub struct InboxView {
    client: Arc<Client>,
    show_done: bool,
    list: ListState,
    scroll: UniformListScrollHandle,
    open: Option<Open>,
    /// A batch to select once the list holds its item.
    want_batch: Option<i64>,
    /// Counts openings.
    runs: u64,
}

impl InboxView {
    /// Makes the view on `client` and reads the open items.
    pub fn new(client: Arc<Client>, cx: &mut Context<'_, Self>) -> Self {
        let mut view = Self {
            client,
            show_done: false,
            list: ListState::default(),
            scroll: UniformListScrollHandle::new(),
            open: None,
            want_batch: None,
            runs: 0,
        };
        view.reload_list(cx);
        view
    }

    /// Shows the review of wiki batch `batch`, with its Inbox item once the list has it.
    pub fn focus_batch(&mut self, batch: i64, cx: &mut Context<'_, Self>) {
        let found = self.list.listed.as_ref().and_then(|listed| {
            listed
                .items
                .iter()
                .find(|item| item.wiki_batch == Some(batch))
                .cloned()
        });
        if let Some(item) = found {
            self.select_item(item, cx);
        } else {
            self.want_batch = Some(batch);
            self.open_detail(None, Detail::WikiBatch(batch), cx);
        }
        cx.notify();
    }

    /// Reacts to Inbox and wiki events the workspace heard.
    pub fn signal(&mut self, signals: &[Signal], cx: &mut Context<'_, Self>) {
        let selected = self.selected();
        let open_batch = match self.open.as_ref().map(|open| &open.detail) {
            Some(Detail::WikiBatch(batch)) => Some(*batch),
            _ => None,
        };
        let (mut list, mut item, mut wiki) = (false, false, false);
        for signal in signals {
            match *signal {
                Signal::Item(id) => {
                    list = true;
                    item |= selected == Some(id);
                }
                Signal::Wiki(batch) => wiki |= batch.is_none() || batch == open_batch,
                Signal::Missed => (list, item, wiki) = (true, true, true),
            }
        }
        if list {
            self.reload_list(cx);
        }
        if item {
            self.reload_item(cx);
        }
        if item || (wiki && open_batch.is_some()) {
            self.load_review(cx);
        }
    }

    /// The identifier of the item on the right.
    fn selected(&self) -> Option<i64> {
        self.open
            .as_ref()
            .and_then(|open| open.item.as_ref())
            .map(|item| item.id)
    }

    /// Reads the list again; what is shown stays until the answer comes.
    fn reload_list(&mut self, cx: &mut Context<'_, Self>) {
        self.list.run += 1;
        self.list.loading = true;
        let run = self.list.run;
        self.call(
            INBOX_LIST,
            serde_json::to_value(inbox::list_params(self.show_done)),
            Ok,
            cx,
            move |this, result: Result<Value, ClientError>, cx| {
                if this.list.run != run {
                    return;
                }
                this.list.loading = false;
                match result
                    .map_err(|error| inbox::error_text(&error))
                    .and_then(|reply| inbox::parse_list(&reply))
                {
                    Ok(listed) => {
                        this.list.error = None;
                        this.list.listed = Some(listed);
                        this.listed(cx);
                    }
                    Err(reason) => this.list.error = Some(reason),
                }
                cx.notify();
            },
        );
        cx.notify();
    }

    /// Brings the item on the right up to date with a fresh list.
    fn listed(&mut self, cx: &mut Context<'_, Self>) {
        let Some(listed) = &self.list.listed else {
            return;
        };
        if let Some(batch) = self.want_batch
            && let Some(item) = listed
                .items
                .iter()
                .find(|item| item.wiki_batch == Some(batch))
        {
            self.want_batch = None;
            let item = item.clone();
            if let Some(open) = self
                .open
                .as_mut()
                .filter(|open| open.item.is_none() && open.detail == Detail::WikiBatch(batch))
            {
                open.item = Some(item);
            }
            return;
        }
        let fresh = self.selected().and_then(|id| listed.get(id)).cloned();
        if let Some(item) = fresh {
            self.set_item(item, cx);
        }
    }

    /// Reads the item on the right again, also when the list no longer holds it.
    fn reload_item(&mut self, cx: &mut Context<'_, Self>) {
        let Some(id) = self.selected() else {
            return;
        };
        self.call(
            INBOX_SHOW,
            serde_json::to_value(inbox::item_params(id, inbox::request_id())),
            Ok,
            cx,
            move |this, result: Result<Value, ClientError>, cx| {
                if let Ok(item) = result
                    .map_err(|error| inbox::error_text(&error))
                    .and_then(|reply| inbox::parse_item(&reply))
                {
                    this.set_item(item, cx);
                }
            },
        );
    }

    /// Replaces the shown copy of `item`; a change of what it asks opens it anew.
    fn set_item(&mut self, item: Item, cx: &mut Context<'_, Self>) {
        let Some(open) = self.open.as_mut() else {
            return;
        };
        if open.item.as_ref().map(|shown| shown.id) != Some(item.id) {
            return;
        }
        let detail = item.detail();
        if detail == open.detail {
            open.item = Some(item);
            cx.notify();
            return;
        }
        // What the last action did stays in view when it changed the item, such as done.
        let said = match &open.review {
            Review::Summary(summary) => summary.said(),
            _ => None,
        };
        self.open_detail(Some(item), detail, cx);
        if let Some(Review::Summary(summary)) = self.open.as_mut().map(|open| &mut open.review) {
            summary.say(said);
        }
    }

    /// Shows `item` on the right.
    fn select_item(&mut self, item: Item, cx: &mut Context<'_, Self>) {
        if self.selected() == Some(item.id) {
            return;
        }
        self.want_batch = None;
        let detail = item.detail();
        self.open_detail(Some(item), detail, cx);
    }

    /// Opens `detail` with a fresh review and starts reading what it needs.
    fn open_detail(&mut self, item: Option<Item>, detail: Detail, cx: &mut Context<'_, Self>) {
        self.runs += 1;
        let review = match &detail {
            Detail::Summary { .. } | Detail::WikiEdit(_) => {
                Review::Summary(summary::Summary::default())
            }
            Detail::WikiBatch(batch) => Review::Batch(Box::new(batch::BatchReview::new(*batch))),
            Detail::BotMemory => Review::Memory(Box::new(memory::MemoryReview::new(None))),
            Detail::BotMemoryBroken(bot) => {
                Review::Memory(Box::new(memory::MemoryReview::new(Some(bot.clone()))))
            }
            Detail::Decision(id) => Review::Decision(Box::new(decision::DecisionReview::new(*id))),
        };
        self.open = Some(Open {
            item,
            detail,
            run: self.runs,
            review,
        });
        self.load_review(cx);
        cx.notify();
    }

    /// Reads what the review on the right shows.
    fn load_review(&mut self, cx: &mut Context<'_, Self>) {
        match self.open.as_ref().map(|open| &open.review) {
            Some(Review::Batch(_)) => self.load_batch(cx),
            Some(Review::Memory(_)) => self.load_memory(cx),
            Some(Review::Decision(_)) => self.load_decision(cx),
            Some(Review::Summary(_)) | None => {}
        }
    }

    /// Lists finished items too, or hides them again.
    fn toggle_done(&mut self, cx: &mut Context<'_, Self>) {
        self.show_done = !self.show_done;
        self.reload_list(cx);
    }

    /// The opening `run`, while it is still on the right.
    fn open_at(&mut self, run: u64) -> Option<&mut Open> {
        self.open.as_mut().filter(|open| open.run == run)
    }

    /// Runs `method` on the background executor and hands the decoded reply to `done`.
    fn call<R: Send + 'static>(
        &self,
        method: &'static str,
        params: serde_json::Result<Value>,
        decode: fn(Value) -> serde_json::Result<R>,
        cx: &mut Context<'_, Self>,
        done: impl FnOnce(&mut Self, Result<R, ClientError>, &mut Context<'_, Self>) + 'static,
    ) {
        self.work(
            move |client| {
                let reply = client.call_json(method.to_owned(), params?, CALL_TIMEOUT)?;
                Ok(decode(reply)?)
            },
            cx,
            done,
        );
    }

    /// Runs `job` with the connection on the background executor and hands its result to `done`.
    fn work<R: Send + 'static>(
        &self,
        job: impl FnOnce(&Client) -> R + Send + 'static,
        cx: &mut Context<'_, Self>,
        done: impl FnOnce(&mut Self, R, &mut Context<'_, Self>) + 'static,
    ) {
        let client = Arc::clone(&self.client);
        let task = cx.background_executor().spawn(async move { job(&client) });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            drop(this.update(cx, |this, cx| done(this, result, cx)));
        })
        .detach();
    }

    /// Draws the head of the detail: the title, and the kind, bot, and age.
    fn render_head(open: &Open) -> AnyElement {
        let (title, meta) = match (&open.item, &open.detail) {
            (Some(item), _) => (item.title.clone(), item.meta(now_ms())),
            (None, Detail::WikiBatch(batch)) => (
                text::inbox::batch_heading(*batch),
                text::inbox::KIND_WIKI_BATCH.get().to_owned(),
            ),
            (None, _) => (String::new(), String::new()),
        };
        div()
            .flex()
            .flex_col()
            .gap_0p5()
            .pb_2()
            .child(
                div()
                    .text_lg()
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(rgb(theme::TEXT))
                    .child(title),
            )
            .child(div().text_xs().text_color(rgb(theme::MUTED)).child(meta))
            .into_any_element()
    }

    /// Draws the right side: the head and review, with the review's actions under them.
    fn render_detail(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let Some(open) = &self.open else {
            return div()
                .flex_1()
                .min_w_0()
                .px_6()
                .py_4()
                .child(note(text::inbox::PICK_ONE.get(), theme::MUTED))
                .into_any_element();
        };
        let (body, actions) = match &open.review {
            Review::Summary(state) => Self::render_summary(open, state, cx),
            Review::Batch(state) => Self::render_batch(state, cx),
            Review::Memory(state) => Self::render_memory(state, cx),
            Review::Decision(state) => Self::render_decision(state, cx),
        };
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .min_h_0()
            .h_full()
            .child(
                div()
                    .id("inbox-detail")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap_2()
                            .w_full()
                            .max_w(px(MAX_DETAIL_WIDTH))
                            .px_6()
                            .py_4()
                            .text_sm()
                            .text_color(rgb(theme::TEXT2))
                            .child(Self::render_head(open))
                            .children(body),
                    ),
            )
            .children(actions)
            .into_any_element()
    }
}

impl Render for InboxView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        // The tab body is not a growing flex child, so a long review would otherwise
        // stretch the view past the window and push the action bar out of sight.
        div()
            .flex()
            .size_full()
            .min_h_0()
            .overflow_hidden()
            .bg(rgb(theme::BG))
            .child(self.render_list(cx))
            .child(self.render_detail(cx))
    }
}

/// The current time in Unix milliseconds.
fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .and_then(|elapsed| i64::try_from(elapsed.as_millis()).ok())
        .unwrap_or(0)
}

/// How a button looks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Look {
    /// The main action: filled.
    Primary,
    /// Another action: outlined.
    Secondary,
}

/// A button; disabled ones are dim and the caller attaches no click.
fn button(
    id: impl Into<gpui::ElementId>,
    label: impl Into<SharedString>,
    look: Look,
    enabled: bool,
) -> Stateful<gpui::Div> {
    let (bg, fg, border) = match (look, enabled) {
        (_, false) => (theme::SURFACE, theme::MUTED2, theme::LINE2),
        (Look::Primary, true) => (theme::TAG_BLUE, theme::BLUE, theme::BLUE),
        (Look::Secondary, true) => (theme::SURFACE, theme::TEXT3, theme::LINE4),
    };
    div()
        .id(id)
        .flex_none()
        .px_3()
        .py_1()
        .rounded_md()
        .border_1()
        .border_color(rgb(border))
        .bg(rgb(bg))
        .text_xs()
        .text_color(rgb(fg))
        .when(enabled, |button| {
            button
                .cursor_pointer()
                .hover(|button| button.bg(rgb(theme::HOVER)))
        })
        .child(label.into())
}

/// A choice that is on or off, such as a checkbox or a radio option.
fn mark(on: bool, radio: bool) -> &'static str {
    match (radio, on) {
        (true, true) => "●",
        (true, false) => "○",
        (false, true) => "☑",
        (false, false) => "☐",
    }
}

/// One line of words in `color`.
fn note(words: impl Into<SharedString>, color: u32) -> AnyElement {
    div()
        .py_1()
        .text_sm()
        .text_color(rgb(color))
        .child(words.into())
        .into_any_element()
}

/// A tinted box of messages above a review, such as outcomes and errors.
fn banner(lines: Vec<(String, u32)>) -> Option<AnyElement> {
    (!lines.is_empty()).then(|| {
        div()
            .flex()
            .flex_col()
            .gap_1()
            .px_3()
            .py_2()
            .rounded_md()
            .bg(rgb(theme::SURFACE))
            .border_1()
            .border_color(rgb(theme::LINE2))
            .children(
                lines
                    .into_iter()
                    .map(|(words, color)| div().text_color(rgb(color)).child(words)),
            )
            .into_any_element()
    })
}

/// The bar of actions under a review: notes on the left, buttons on the right.
fn actions(notes: Vec<String>, buttons: Vec<AnyElement>) -> AnyElement {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap_2()
        .px_6()
        .py_2()
        .border_t_1()
        .border_color(rgb(theme::LINE))
        .bg(rgb(theme::PANEL))
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .children(notes.into_iter().map(|line| div().child(line))),
        )
        .children(buttons)
        .into_any_element()
}

/// The short age of an item, for the list.
fn age(item: &Item) -> String {
    agents::elapsed(now_ms(), item.created_at)
}
