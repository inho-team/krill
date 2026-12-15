//! Chat pane: an agent terminal's conversation read from its transcript.
//!
//! The first page comes from `chat.history`; a subscription opened at the
//! page's resume cursor then adds new rows. The subscription is read on its own
//! thread, like terminal output in [`crate::feed`], and closed when the view goes away.
//! Replies, prompt answers, and stop requests live in the `reply` submodule.

mod reply;

use std::sync::Arc;
use std::thread;
use std::time::Duration;

use futures::StreamExt;
use futures::channel::mpsc::{UnboundedReceiver, UnboundedSender, unbounded};
use gpui::{
    AnyElement, App, AsyncApp, Context, Entity, IntoElement, ListAlignment, ListScrollEvent,
    ListState, Render, SharedString, Subscription, WeakEntity, Window, div, list, prelude::*, px,
    rgb,
};
use krill_client::{Client, ClientError, events::EventLines};
use krill_protocol::agent::{
    CHAT_HISTORY, ChatEvent, ChatHistoryParams, ChatHistoryResult, ChatItem, ChatRole,
};
use krill_protocol::api::TermId;

use crate::chat::{Change, History, Row};
use crate::text;
use crate::text_field::{FieldEvent, TextField};
use crate::theme;

/// How long opening the subscription may take.
const OPEN_TIMEOUT: Duration = Duration::from_secs(10);
/// Code a daemon without `chat.history` answers with.
const METHOD_NOT_FOUND: i32 = -32601;

/// A message from the subscription thread.
enum Feed {
    /// The subscription is open; keeping it lets the view close it.
    Opened(Arc<EventLines>),
    /// One stream line.
    Line(String),
    /// The subscription could not open or ended, with the reason.
    Ended(String),
}

/// What the conversation area shows besides its rows.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Status {
    /// The first page is being read.
    Loading,
    /// Rows arrive from the subscription.
    Live,
    /// The first page or the subscription failed; the user may retry.
    Failed(String),
}

/// Loading state of older pages.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Earlier {
    Idle,
    Loading,
    Failed(String),
}

/// The conversation of one agent terminal.
pub struct ChatView {
    client: Arc<Client>,
    id: TermId,
    history: History,
    /// Row 0 is the top line (older rows, start, or limit); rows follow from 1.
    list: ListState,
    status: Status,
    earlier: Earlier,
    lines: Option<Arc<EventLines>>,
    /// Counts restarts so results of an abandoned run are dropped.
    run: u64,
    /// Replies, the prompt card, and the stop button.
    reply: reply::Reply,
    composer: Entity<TextField>,
    _composer: Subscription,
}

impl ChatView {
    /// Starts reading the conversation of terminal `id`.
    pub fn new(client: Arc<Client>, id: TermId, cx: &mut Context<'_, Self>) -> Self {
        let list = ListState::new(1, ListAlignment::Bottom, px(400.0));
        let weak = cx.weak_entity();
        list.set_scroll_handler(move |event: &ListScrollEvent, _, cx| {
            if event.visible_range.start == 0 {
                drop(weak.update(cx, ChatView::load_earlier));
            }
        });
        let composer = cx.new(|cx| {
            TextField::new("", cx)
                .with_placeholder(text::chat::REPLY_PLACEHOLDER.get().to_owned())
                .multiline()
        });
        let events = cx.subscribe(&composer, |this, _, event: &FieldEvent, cx| {
            if let FieldEvent::Submit(text) = event {
                this.submit(text, cx);
            }
        });
        let mut view = Self {
            client,
            id,
            history: History::default(),
            list,
            status: Status::Loading,
            earlier: Earlier::Idle,
            lines: None,
            run: 0,
            reply: reply::Reply::default(),
            composer,
            _composer: events,
        };
        view.start(cx);
        view
    }

    /// Gives keyboard focus to the reply field.
    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        let field = self.composer.clone();
        field.update(cx, |field, cx| field.focus(window, cx));
    }

    /// Drops what is shown and reads the conversation again from the newest page.
    fn start(&mut self, cx: &mut Context<'_, Self>) {
        self.close();
        self.run += 1;
        self.history = History::default();
        self.list.reset(1);
        self.status = Status::Loading;
        self.earlier = Earlier::Idle;
        let run = self.run;
        let page = self.page(None, None, cx);
        cx.spawn(async move |this, cx| {
            let page = page.await;
            drop(this.update(cx, |this, cx| this.first_page(run, page, cx)));
        })
        .detach();
        cx.notify();
    }

    fn page(
        &self,
        before: Option<u64>,
        session: Option<String>,
        cx: &Context<'_, Self>,
    ) -> gpui::Task<Result<ChatHistoryResult, ClientError>> {
        let client = Arc::clone(&self.client);
        let params = ChatHistoryParams {
            id: self.id,
            before,
            max_bytes: None,
            session,
        };
        cx.background_executor()
            .spawn(async move { client.call(CHAT_HISTORY, &params) })
    }

    fn first_page(
        &mut self,
        run: u64,
        page: Result<ChatHistoryResult, ClientError>,
        cx: &mut Context<'_, Self>,
    ) {
        if run != self.run {
            return;
        }
        match page {
            Ok(page) => {
                self.history.first_page(page);
                self.list.reset(self.history.rows().len() + 1);
                self.subscribe(self.history.resume(), cx);
            }
            // An older daemon keeps no history pages but still streams new rows.
            Err(ClientError::Rpc(error)) if error.code == METHOD_NOT_FOUND => {
                self.subscribe(None, cx);
            }
            Err(error) => self.status = Status::Failed(error_text(&error)),
        }
        cx.notify();
    }

    fn subscribe(&mut self, cursor: Option<u64>, cx: &mut Context<'_, Self>) {
        let (sender, receiver) = unbounded();
        let client = Arc::clone(&self.client);
        let id = self.id;
        let spawned = thread::Builder::new()
            .name("krill-desktop-chat".into())
            .spawn(move || read(&client, id, cursor, &sender));
        if let Err(error) = spawned {
            self.status = Status::Failed(error.to_string());
            return;
        }
        self.status = Status::Live;
        let run = self.run;
        cx.spawn(async move |this, cx| receive(this, receiver, run, cx).await)
            .detach();
    }

    /// Applies a burst of subscription messages; returns `false` once the run is over.
    fn feed(&mut self, run: u64, burst: Vec<Feed>, cx: &mut Context<'_, Self>) -> bool {
        if run != self.run {
            return false;
        }
        for message in burst {
            match message {
                Feed::Opened(lines) => self.lines = Some(lines),
                Feed::Line(line) if !self.line(&line, cx) => return false,
                Feed::Line(_) => {}
                Feed::Ended(reason) => {
                    self.lines = None;
                    self.status = Status::Failed(reason);
                    cx.notify();
                    return false;
                }
            }
        }
        cx.notify();
        true
    }

    /// Applies one stream line; returns `false` when it restarted the conversation.
    fn line(&mut self, line: &str, cx: &mut Context<'_, Self>) -> bool {
        // A line this client cannot read is skipped rather than ending the stream.
        let Ok(event) = serde_json::from_str::<ChatEvent>(line) else {
            return true;
        };
        let before = self.history.rows().len();
        match self.history.event(event) {
            Change::Added(dropped) => {
                self.list.splice(1..1 + dropped, 0);
                let at = 1 + before - dropped;
                self.list.splice(at..at, 1);
                true
            }
            Change::Reset => {
                self.start(cx);
                false
            }
            Change::Ignored | Change::CaughtUp => true,
        }
    }

    /// Reads the page before the oldest shown row, when one exists and fits.
    fn load_earlier(&mut self, cx: &mut Context<'_, Self>) {
        if self.status != Status::Live || self.earlier == Earlier::Loading {
            return;
        }
        let Some((before, session)) = self.history.older_request() else {
            return;
        };
        let session = session.map(str::to_owned);
        self.earlier = Earlier::Loading;
        let run = self.run;
        let page = self.page(Some(before), session, cx);
        cx.spawn(async move |this, cx| {
            let page = page.await;
            drop(this.update(cx, |this, cx| this.earlier_page(run, before, page, cx)));
        })
        .detach();
        cx.notify();
    }

    fn earlier_page(
        &mut self,
        run: u64,
        asked: u64,
        page: Result<ChatHistoryResult, ClientError>,
        cx: &mut Context<'_, Self>,
    ) {
        if run != self.run {
            return;
        }
        self.earlier = Earlier::Idle;
        match page.map(|page| self.history.older_page(asked, page)) {
            Ok(Ok(added)) => self.list.splice(1..1, added),
            // The transcript was replaced; start over from its newest page.
            Ok(Err(_)) => self.start(cx),
            Err(error) => self.earlier = Earlier::Failed(error_text(&error)),
        }
        cx.notify();
    }

    fn toggle(&mut self, index: usize, cx: &mut Context<'_, Self>) {
        self.history.toggle(index);
        self.list.remeasure_items(index + 1..index + 2);
        cx.notify();
    }

    fn close(&mut self) {
        if let Some(lines) = self.lines.take() {
            lines.close();
        }
    }

    fn render_item(&mut self, index: usize, cx: &mut Context<'_, Self>) -> AnyElement {
        match index.checked_sub(1) {
            None => self.render_top(cx),
            Some(row) => match self.history.rows().get(row) {
                Some(found) => render_row(row, found, cx),
                None => div().into_any_element(),
            },
        }
    }

    /// The line above the oldest row: a button for older rows, the limit note, or nothing.
    fn render_top(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let note = |text: String| {
            div()
                .py_2()
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .child(text)
        };
        if self.history.older_capped() {
            return note(text::chat::OLDER_CAPPED.get().to_owned()).into_any_element();
        }
        if self.history.older_request().is_none() {
            return div().h(px(8.0)).into_any_element();
        }
        let label = match &self.earlier {
            Earlier::Idle => text::chat::LOAD_EARLIER.get().to_owned(),
            Earlier::Loading => text::chat::LOADING_EARLIER.get().to_owned(),
            Earlier::Failed(error) => text::chat::earlier_failed(error),
        };
        note(label)
            .id("chat-earlier")
            .cursor_pointer()
            .hover(|line| line.text_color(rgb(theme::TEXT)))
            .on_click(cx.listener(|this, _, _, cx| this.load_earlier(cx)))
            .into_any_element()
    }

    fn render_status(&self, cx: &mut Context<'_, Self>) -> Option<AnyElement> {
        let (text, retry) = match &self.status {
            Status::Live if self.history.rows().is_empty() && self.history.caught_up() => {
                (text::chat::NO_MESSAGES.get().to_owned(), false)
            }
            Status::Live => return None,
            Status::Loading => (text::chat::LOADING_CHAT.get().to_owned(), false),
            Status::Failed(error) => (text::chat::chat_failed(error), true),
        };
        let retry = retry.then(|| {
            div()
                .id("chat-retry")
                .px_2()
                .rounded_md()
                .text_color(rgb(theme::AMBER))
                .cursor_pointer()
                .hover(|button| button.bg(rgb(theme::HOVER)))
                .child(text::chat::RECONNECT.get())
                .on_click(cx.listener(|this, _, _, cx| this.start(cx)))
        });
        Some(
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap_2()
                .px_3()
                .py_1()
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .bg(rgb(theme::PANEL))
                .child(div().flex_1().min_w_0().child(text))
                .children(retry)
                .into_any_element(),
        )
    }
}

impl Drop for ChatView {
    fn drop(&mut self) {
        // Closing wakes the reader thread so it can end.
        self.close();
    }
}

impl Render for ChatView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let rows = list(
            self.list.clone(),
            cx.processor(|this, index, _, cx| this.render_item(index, cx)),
        )
        .size_full()
        .px_3();
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(rgb(theme::BG))
            .text_sm()
            .children(self.render_status(cx))
            .child(div().flex_1().min_h_0().child(rows))
            .child(self.render_reply(cx))
    }
}

/// Draws one conversation row.
fn render_row(index: usize, row: &Row, cx: &mut Context<'_, ChatView>) -> AnyElement {
    let cut = row.truncated.then(|| {
        div()
            .text_xs()
            .text_color(rgb(theme::MUTED2))
            .child(text::chat::TRUNCATED.get())
    });
    match &row.item {
        ChatItem::Message {
            role: ChatRole::User,
            text,
        } => div()
            .flex()
            .w_full()
            .justify_end()
            .py_1()
            .child(
                div()
                    .max_w(gpui::relative(0.8))
                    .px_3()
                    .py_2()
                    .rounded_lg()
                    .bg(rgb(theme::ACTIVE))
                    .child(SharedString::from(text.clone()))
                    .children(cut),
            )
            .into_any_element(),
        ChatItem::Message {
            role: ChatRole::Assistant,
            text,
        } => div()
            .py_1()
            .text_color(rgb(theme::TEXT2))
            .child(SharedString::from(text.clone()))
            .children(cut)
            .into_any_element(),
        ChatItem::ToolCall { name, summary } => tool_row(
            index,
            row.open,
            tool_text("⚙", name, summary, row.open),
            theme::MUTED,
            cx,
        ),
        ChatItem::ToolResult {
            name,
            summary,
            error,
        } => {
            let color = if *error {
                theme::RED_TEXT
            } else {
                theme::MUTED2
            };
            let name = name.as_deref().unwrap_or(text::chat::RESULT.get());
            tool_row(
                index,
                row.open,
                tool_text("↳", name, summary, row.open),
                color,
                cx,
            )
        }
    }
}

/// Builds a tool row's text: its first summary line while folded, all of it while open.
fn tool_text(mark: &str, name: &str, summary: &str, open: bool) -> String {
    let mut lines = summary.lines();
    let first = lines.next().unwrap_or_default();
    if open {
        format!("{mark} {name} · {summary}")
    } else if lines.next().is_some() {
        format!("{mark} {name} · {first} …")
    } else {
        format!("{mark} {name} · {first}")
    }
}

/// Draws a tool call or result: one line, or the whole summary while open.
fn tool_row(
    index: usize,
    open: bool,
    text: String,
    color: u32,
    cx: &mut Context<'_, ChatView>,
) -> AnyElement {
    div()
        .id(("chat-tool", index))
        .py_0p5()
        .text_xs()
        .text_color(rgb(color))
        .cursor_pointer()
        .hover(|line| line.bg(rgb(theme::HOVER)))
        .when(!open, |line| {
            line.overflow_hidden().whitespace_nowrap().text_ellipsis()
        })
        .child(SharedString::from(text))
        .on_click(cx.listener(move |this, _, _, cx| this.toggle(index, cx)))
        .into_any_element()
}

/// Reads the subscription on its own thread until it ends or the view stops listening.
fn read(client: &Client, id: TermId, cursor: Option<u64>, sender: &UnboundedSender<Feed>) {
    let lines = match EventLines::chat(client, id, cursor, OPEN_TIMEOUT) {
        Ok(lines) => Arc::new(lines),
        Err(error) => {
            drop(sender.unbounded_send(Feed::Ended(error_text(&error))));
            return;
        }
    };
    if sender
        .unbounded_send(Feed::Opened(Arc::clone(&lines)))
        .is_err()
    {
        lines.close();
        return;
    }
    loop {
        let message = match lines.next_line() {
            Ok(line) => Feed::Line(line),
            Err(error) => Feed::Ended(error_text(&error)),
        };
        let ended = matches!(message, Feed::Ended(_));
        if sender.unbounded_send(message).is_err() {
            lines.close();
            return;
        }
        if ended {
            return;
        }
    }
}

/// Hands subscription messages to the view, a burst at a time.
async fn receive(
    view: WeakEntity<ChatView>,
    mut receiver: UnboundedReceiver<Feed>,
    run: u64,
    cx: &mut AsyncApp,
) {
    while let Some(first) = receiver.next().await {
        let mut burst = vec![first];
        while let Ok(more) = receiver.try_recv() {
            burst.push(more);
        }
        let going = view.update(cx, |view, cx| view.feed(run, burst, cx));
        if !matches!(going, Ok(true)) {
            break;
        }
    }
}

/// Words for a failed chat request.
fn error_text(error: &ClientError) -> String {
    match error {
        ClientError::Rpc(error) => match error.message.as_str() {
            "stale_chat_history" => text::chat::STALE_HISTORY.get().to_owned(),
            "no_transcript" => text::chat::NO_TRANSCRIPT.get().to_owned(),
            message => message.to_owned(),
        },
        ClientError::Timeout => text::chat::TIMEOUT.get().to_owned(),
        ClientError::Unavailable => text::chat::UNAVAILABLE.get().to_owned(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folded_tool_text_keeps_the_first_line() {
        assert_eq!(tool_text("↳", "결과", "a\nb", false), "↳ 결과 · a …");
        assert_eq!(tool_text("↳", "결과", "a", false), "↳ 결과 · a");
        assert_eq!(tool_text("⚙", "Read", "a\nb", true), "⚙ Read · a\nb");
    }
}
