//! Agent conversation history kept for one Chat pane, following the mobile Chat rules.

use krill_client::ClientError;
use krill_protocol::agent::{
    ChatEvent, ChatHistoryEntry, ChatHistoryResult, ChatItem, ChatReplyResult,
};
use krill_protocol::api::PROMPT_PENDING;

use crate::text;

/// Most rows kept in memory for one conversation.
pub const MAX_ROWS: usize = 800;
/// Most bytes of item text kept in memory for one conversation.
pub const MAX_BYTES: usize = 4 << 20;
/// Rows one older page may add; older pages stop once they would cross the limits.
pub const PAGE_ROWS: usize = 200;
/// Bytes one older page may add.
pub const PAGE_BYTES: usize = 1 << 20;
/// Most bytes one reply may carry.
pub const MAX_REPLY: usize = 16 * 1024;
/// Fixed cost counted for each row besides its text.
const ROW_OVERHEAD: usize = 64;

/// One conversation item with its transcript cursor.
#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    /// Transcript cursor; rows from one source line share it.
    pub cursor: u64,
    /// The normalized item.
    pub item: ChatItem,
    /// Whether the daemon omitted part of the item.
    pub truncated: bool,
    /// Whether a tool row shows its whole summary.
    pub open: bool,
    bytes: usize,
}

impl Row {
    fn new(cursor: u64, item: ChatItem, truncated: bool) -> Self {
        let text = match &item {
            ChatItem::Message { text, .. } => text.len(),
            ChatItem::ToolCall { name, summary } => name.len() + summary.len(),
            ChatItem::ToolResult { name, summary, .. } => {
                name.as_ref().map_or(0, String::len) + summary.len()
            }
        };
        Self {
            cursor,
            item,
            truncated,
            open: false,
            bytes: text + ROW_OVERHEAD,
        }
    }

    fn from_history(entry: ChatHistoryEntry) -> Self {
        Self::new(entry.entry.cursor, entry.entry.item, entry.truncated)
    }
}

/// What a live line did to the history.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Change {
    /// A row was added at the end after dropping this many of the oldest rows.
    Added(usize),
    /// The line was older than what is shown, or not an item.
    Ignored,
    /// The transcript was replaced; the history was cleared and must be read again.
    Reset,
    /// Every available line has been delivered.
    CaughtUp,
}

/// Why an older page was refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Older {
    /// The page belongs to another session or does not move backwards; read from the start.
    Stale,
}

/// History of one agent conversation, newest last.
#[derive(Debug, Default)]
pub struct History {
    rows: Vec<Row>,
    bytes: usize,
    /// Boundary for the next older page, or `None` at the start of the transcript.
    before: Option<u64>,
    /// Cursor after the newest delivered line; live lines below it are repeats.
    cursor: Option<u64>,
    session: Option<String>,
    loaded: bool,
    caught_up: bool,
}

impl History {
    /// Shown rows, oldest first.
    #[must_use]
    pub fn rows(&self) -> &[Row] {
        &self.rows
    }

    /// Whether the first page has been read.
    #[must_use]
    pub const fn loaded(&self) -> bool {
        self.loaded
    }

    /// Whether the live stream has delivered every available line.
    #[must_use]
    pub const fn caught_up(&self) -> bool {
        self.caught_up
    }

    /// Cursor to open the live subscription at.
    #[must_use]
    pub const fn resume(&self) -> Option<u64> {
        self.cursor
    }

    /// Parameters for the next older page, if one exists and fits under the limits.
    #[must_use]
    pub fn older_request(&self) -> Option<(u64, Option<&str>)> {
        let before = self.before?;
        let fits = self.rows.len() + PAGE_ROWS <= MAX_ROWS && self.bytes + PAGE_BYTES <= MAX_BYTES;
        fits.then_some((before, self.session.as_deref()))
    }

    /// Whether older rows exist that the limits keep from loading.
    #[must_use]
    pub fn older_capped(&self) -> bool {
        self.before.is_some() && self.older_request().is_none()
    }

    /// Replaces everything with the newest page.
    pub fn first_page(&mut self, page: ChatHistoryResult) {
        *self = Self::default();
        self.session = Some(page.session);
        self.before = page.page.before;
        self.cursor = Some(page.page.resume);
        self.loaded = true;
        for entry in page.page.entries {
            self.push(Row::from_history(entry));
        }
        if self.trim() > 0 {
            self.before = self.rows.first().map(|row| row.cursor);
        }
    }

    /// Shows or folds the whole summary of the tool row at `index`.
    pub fn toggle(&mut self, index: usize) {
        if let Some(row) = self.rows.get_mut(index) {
            row.open = !row.open;
        }
    }

    /// Puts an older page in front of the shown rows and returns how many rows it added.
    ///
    /// # Errors
    /// Returns [`Older::Stale`] when the page is from another session or does not move back.
    pub fn older_page(&mut self, asked: u64, page: ChatHistoryResult) -> Result<usize, Older> {
        if self.session.as_deref() != Some(page.session.as_str())
            || page.page.before.is_some_and(|before| before >= asked)
        {
            return Err(Older::Stale);
        }
        if self.before != Some(asked) {
            // A reset or another page replaced the boundary meanwhile.
            return Ok(0);
        }
        let mut older: Vec<Row> = page
            .page
            .entries
            .into_iter()
            .map(Row::from_history)
            .collect();
        let added = older.len();
        self.bytes += older.iter().map(|row| row.bytes).sum::<usize>();
        older.append(&mut self.rows);
        self.rows = older;
        self.before = page.page.before;
        Ok(added)
    }

    /// Applies one live stream line.
    pub fn event(&mut self, event: ChatEvent) -> Change {
        match event {
            ChatEvent::Reset => {
                *self = Self::default();
                Change::Reset
            }
            ChatEvent::CaughtUp => {
                self.caught_up = true;
                Change::CaughtUp
            }
            ChatEvent::Entry { entry } => {
                if self.cursor.is_some_and(|cursor| entry.cursor < cursor) {
                    return Change::Ignored;
                }
                self.cursor = Some(entry.cursor);
                self.push(Row::new(entry.cursor, entry.item, false));
                let dropped = self.trim();
                if dropped > 0 {
                    self.before = self.rows.first().map(|row| row.cursor);
                }
                Change::Added(dropped)
            }
        }
    }

    fn push(&mut self, row: Row) {
        self.bytes += row.bytes;
        self.rows.push(row);
    }

    /// Drops the oldest rows, a whole cursor group at a time, until under the limits.
    ///
    /// Returns how many rows were dropped.
    fn trim(&mut self) -> usize {
        let mut dropped = 0;
        while self.rows.len() - dropped > MAX_ROWS || self.bytes > MAX_BYTES {
            let Some(cursor) = self.rows.get(dropped).map(|row| row.cursor) else {
                break;
            };
            while let Some(row) = self.rows.get(dropped).filter(|row| row.cursor == cursor) {
                self.bytes -= row.bytes;
                dropped += 1;
            }
        }
        drop(self.rows.drain(..dropped));
        dropped
    }
}

/// Where a reply stands after it was handed to the daemon.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Delivery {
    /// The request is running.
    Sending,
    /// The daemon may or may not have written it; check the terminal before resending.
    Unconfirmed,
    /// The daemon refused it, so nothing was written.
    Rejected,
    /// The terminal's input queue was full.
    QueueFull,
    /// The terminal no longer takes input.
    Closed,
    /// Writing to the terminal failed.
    WriteFailed,
}

impl Delivery {
    /// Words shown under an unsent reply.
    #[must_use]
    pub fn text(self) -> &'static str {
        match self {
            Self::Sending => text::chat::DELIVERY_SENDING,
            Self::Unconfirmed => text::chat::DELIVERY_UNCONFIRMED,
            Self::Rejected => text::chat::DELIVERY_REJECTED,
            Self::QueueFull => text::chat::DELIVERY_QUEUE_FULL,
            Self::Closed => text::chat::DELIVERY_CLOSED,
            Self::WriteFailed => text::chat::DELIVERY_WRITE_FAILED,
        }
        .get()
    }
}

/// Classifies a `chat.reply` result the way the mobile app does; `None` means written.
#[must_use]
pub fn delivery(result: &Result<ChatReplyResult, ClientError>) -> Option<Delivery> {
    match result {
        Ok(reply) if reply.confirmed => None,
        Err(ClientError::Rpc(error)) => Some(match error.message.as_str() {
            "terminal_input_queue_full" => Delivery::QueueFull,
            "terminal_input_closed" => Delivery::Closed,
            "terminal_input_write_failed" => Delivery::WriteFailed,
            _ if matches!(error.code, PROMPT_PENDING | -32602 | -32001 | -32004) => {
                Delivery::Rejected
            }
            _ => Delivery::Unconfirmed,
        }),
        // An unconfirmed write, or a request that may have reached the daemon before the
        // connection failed.
        Ok(_) | Err(_) => Some(Delivery::Unconfirmed),
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::agent::{ChatEntry, ChatHistoryPage, ChatRole};

    use super::*;

    fn message(text: &str) -> ChatItem {
        ChatItem::Message {
            role: ChatRole::Assistant,
            text: text.to_owned(),
        }
    }

    fn entry(cursor: u64, text: &str) -> ChatHistoryEntry {
        ChatHistoryEntry {
            entry: ChatEntry {
                cursor,
                at: None,
                item: message(text),
            },
            truncated: false,
        }
    }

    fn page(session: &str, cursors: &[u64], before: Option<u64>, resume: u64) -> ChatHistoryResult {
        ChatHistoryResult {
            session: session.to_owned(),
            page: ChatHistoryPage {
                entries: cursors.iter().map(|&c| entry(c, "x")).collect(),
                before,
                resume,
            },
        }
    }

    fn live(cursor: u64) -> ChatEvent {
        ChatEvent::Entry {
            entry: ChatEntry {
                cursor,
                at: None,
                item: message("live"),
            },
        }
    }

    fn cursors(history: &History) -> Vec<u64> {
        history.rows().iter().map(|row| row.cursor).collect()
    }

    #[test]
    fn live_lines_older_than_the_page_are_ignored() {
        let mut history = History::default();
        history.first_page(page("s", &[10, 20], Some(10), 30));
        assert_eq!(history.event(live(25)), Change::Ignored);
        assert_eq!(history.event(live(30)), Change::Added(0));
        assert_eq!(history.event(live(40)), Change::Added(0));
        assert_eq!(cursors(&history), [10, 20, 30, 40]);
        assert_eq!(history.resume(), Some(40));
    }

    #[test]
    fn older_pages_prepend_and_refuse_stale_sessions() {
        let mut history = History::default();
        history.first_page(page("s", &[30, 40], Some(30), 50));
        assert_eq!(history.older_request(), Some((30, Some("s"))));
        assert_eq!(history.older_page(30, page("s", &[10, 20], None, 0)), Ok(2));
        assert_eq!(cursors(&history), [10, 20, 30, 40]);
        assert_eq!(history.older_request(), None);
        assert!(!history.older_capped());

        let mut other = History::default();
        other.first_page(page("s", &[30], Some(30), 40));
        assert_eq!(
            other.older_page(30, page("t", &[10], None, 0)),
            Err(Older::Stale)
        );
        assert_eq!(
            other.older_page(30, page("s", &[10], Some(30), 0)),
            Err(Older::Stale)
        );
    }

    #[test]
    fn live_overflow_drops_whole_oldest_groups() {
        let mut history = History::default();
        history.first_page(page("s", &[], None, 0));
        // Two rows share cursor 0, so they leave together.
        assert_eq!(history.event(live(0)), Change::Added(0));
        for cursor in 0..u64::try_from(MAX_ROWS - 1).unwrap_or(0) {
            assert_eq!(history.event(live(cursor)), Change::Added(0));
        }
        // The next row crosses the limit and takes the two-row group with it.
        assert_eq!(history.event(live(800)), Change::Added(2));
        assert_eq!(history.rows().len(), MAX_ROWS - 1);
        assert_eq!(history.rows().first().map(|row| row.cursor), Some(1));
        assert_eq!(history.older_request(), None);
        assert!(history.older_capped());
    }

    fn rpc(code: i32, message: &str) -> Result<ChatReplyResult, ClientError> {
        Err(ClientError::Rpc(krill_protocol::rpc::RpcError {
            code,
            message: message.to_owned(),
            data: None,
        }))
    }

    #[test]
    fn replies_are_classified_like_mobile() {
        assert_eq!(delivery(&Ok(ChatReplyResult { confirmed: true })), None);
        assert_eq!(
            delivery(&Ok(ChatReplyResult { confirmed: false })),
            Some(Delivery::Unconfirmed)
        );
        assert_eq!(
            delivery(&rpc(-32000, "terminal_input_queue_full")),
            Some(Delivery::QueueFull)
        );
        assert_eq!(
            delivery(&rpc(-32000, "terminal_input_closed")),
            Some(Delivery::Closed)
        );
        assert_eq!(
            delivery(&rpc(-32000, "terminal_input_write_failed")),
            Some(Delivery::WriteFailed)
        );
        for code in [PROMPT_PENDING, -32602, -32001, -32004] {
            assert_eq!(delivery(&rpc(code, "x")), Some(Delivery::Rejected));
        }
        assert_eq!(delivery(&rpc(-32000, "x")), Some(Delivery::Unconfirmed));
        assert_eq!(
            delivery(&Err(ClientError::Timeout)),
            Some(Delivery::Unconfirmed)
        );
    }

    #[test]
    fn reset_clears_and_caught_up_is_remembered() {
        let mut history = History::default();
        history.first_page(page("s", &[1], None, 2));
        assert_eq!(history.event(ChatEvent::CaughtUp), Change::CaughtUp);
        assert!(history.caught_up());
        assert_eq!(history.event(ChatEvent::Reset), Change::Reset);
        assert!(!history.loaded());
        assert_eq!(history.rows(), []);
    }
}
