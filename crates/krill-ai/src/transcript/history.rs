use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;

use krill_protocol::agent::{ChatEntry, ChatHistoryEntry, ChatHistoryPage, ChatItem, ChatRole};
use krill_protocol::api::AgentKind;

use super::{MAX_LINE, bounded, decode, items, open_regular};

const CHUNK: usize = 8192;
const SCAN_BYTES: u64 = 4 << 20;
const ROWS: usize = 200;
const PREVIEW_BYTES: usize = 8 << 10;
const ENVELOPE_BYTES: usize = 256;

/// Reads a bounded page of complete transcript records ending before a cursor.
///
/// Rows are returned oldest first. A transcript record can normalize to several
/// rows and is advanced as a unit, including when only a preview fits. Other
/// records are left for the next request. A page can be empty while scanning
/// metadata and still have a continuation. Scan work is bounded between records.
///
/// # Errors
///
/// Returns an error if the file cannot be read or the cursor is past its end.
pub fn read_history(
    path: &Path,
    agent: AgentKind,
    before: Option<u64>,
    max_bytes: usize,
) -> io::Result<ChatHistoryPage> {
    let file = open_regular(path)?;
    let len = file.metadata()?.len();
    let end = before.map_or(len, |cursor| cursor.saturating_sub(1));
    if end > len {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "stale chat cursor",
        ));
    }
    let mut lines = ReverseLines::new(file, end);
    let mut record = Vec::new();
    let resume = lines.previous(&mut record)?.0;
    let mut page = Page::new(max_bytes, resume);
    let mut cursor = resume;
    while cursor > 0 {
        let (next, oversized) = lines.previous(&mut record)?;
        if !page.push(agent, cursor, &record, oversized)? {
            break;
        }
        cursor = next;
        if end - cursor >= SCAN_BYTES {
            break;
        }
    }
    Ok(page.finish(cursor))
}

struct Page {
    entries: Vec<ChatHistoryEntry>,
    remaining: usize,
    budget: usize,
    resume: u64,
}

impl Page {
    fn new(max_bytes: usize, resume: u64) -> Self {
        let budget = max_bytes.saturating_sub(ENVELOPE_BYTES);
        Self {
            entries: Vec::new(),
            remaining: budget,
            budget,
            resume,
        }
    }

    fn push(
        &mut self,
        agent: AgentKind,
        cursor: u64,
        record: &[u8],
        oversized: bool,
    ) -> io::Result<bool> {
        let mut group: Vec<ChatHistoryEntry> = Vec::new();
        let mut bytes = 0;
        let mut group_truncated = false;
        for mut row in read_rows(agent, cursor, record, oversized).take(ROWS + 1) {
            let size = cap_entry(&mut row, self.budget)?;
            if group.len() == ROWS || bytes + size > self.budget {
                group_truncated = true;
                break;
            }
            group.push(row);
            bytes += size;
        }
        if group_truncated && let Some(last) = group.last_mut() {
            // Reserve room for this marker on every row.
            last.truncated = true;
        }
        if self.entries.len() + group.len() > ROWS || bytes > self.remaining {
            return Ok(false);
        }
        // Traversal goes backwards by record, but rows within a record keep their order.
        self.entries.extend(group.into_iter().rev());
        self.remaining -= bytes;
        Ok(true)
    }

    fn finish(mut self, cursor: u64) -> ChatHistoryPage {
        self.entries.reverse();
        ChatHistoryPage {
            entries: self.entries,
            before: (cursor > 0).then_some(cursor + 1),
            resume: self.resume,
        }
    }
}

fn read_rows(
    agent: AgentKind,
    cursor: u64,
    line: &[u8],
    oversized: bool,
) -> impl Iterator<Item = ChatHistoryEntry> {
    let decoded = (!oversized).then(|| decode(line)).flatten();
    let at = decoded
        .as_ref()
        .and_then(|value| value.get("timestamp")?.as_str())
        .map(|time| bounded(time, 64));
    let items = if oversized {
        vec![ChatItem::Message {
            role: ChatRole::Assistant,
            text: String::new(),
        }]
    } else {
        decoded
            .as_ref()
            .map_or_else(Vec::new, |value| items(agent, value))
    };
    items.into_iter().map(move |item| ChatHistoryEntry {
        entry: ChatEntry {
            cursor,
            at: at.clone(),
            item,
        },
        truncated: oversized,
    })
}

fn cap_entry(row: &mut ChatHistoryEntry, budget: usize) -> io::Result<usize> {
    if let ChatItem::Message { text, .. } = &mut row.entry.item {
        row.truncated |= shorten(text, PREVIEW_BYTES);
    }
    let size = encoded_size(row)?;
    if size <= budget {
        return Ok(size);
    }
    // JSON may expand one UTF-8 byte to six bytes. Allow for all text fields and
    // the fixed fields in the smallest permitted response.
    let limit = budget.saturating_sub(256) / 18;
    if let Some(at) = &mut row.entry.at {
        let _truncated = shorten(at, limit);
    }
    match &mut row.entry.item {
        ChatItem::Message { text, .. } => {
            let _truncated = shorten(text, limit);
        }
        ChatItem::ToolCall { name, summary } => {
            let _truncated = shorten(name, limit);
            let _truncated = shorten(summary, limit);
        }
        ChatItem::ToolResult { name, summary, .. } => {
            let _truncated = shorten(summary, limit);
            if let Some(name) = name {
                let _truncated = shorten(name, limit);
            }
        }
    }
    row.truncated = true;
    encoded_size(row)
}

fn shorten(text: &mut String, limit: usize) -> bool {
    let end = text.floor_char_boundary(limit);
    let truncated = end < text.len();
    text.truncate(end);
    truncated
}

fn encoded_size(row: &ChatHistoryEntry) -> io::Result<usize> {
    // The comma and the optional truncation flag may be added later.
    Ok(serde_json::to_vec(row)?.len() + 20)
}

struct ReverseLines {
    file: File,
    chunk: Vec<u8>,
    unread: usize,
    offset: u64,
}

impl ReverseLines {
    fn new(file: File, end: u64) -> Self {
        Self {
            file,
            chunk: Vec::new(),
            unread: 0,
            offset: end,
        }
    }

    // Consumes the delimiter as well, returning its end cursor for the next record.
    fn previous(&mut self, record: &mut Vec<u8>) -> io::Result<(u64, bool)> {
        record.clear();
        let mut oversized = false;
        while self.refill()? {
            let bytes = self.chunk.get(..self.unread).unwrap_or_default();
            let newline = bytes.iter().rposition(|&byte| byte == b'\n');
            let start = newline.map_or(0, |index| index + 1);
            let part = bytes.get(start..).unwrap_or_default();
            oversized |= record.len() + part.len() > MAX_LINE;
            if !oversized {
                record.extend(part.iter().rev());
            }
            self.unread = start.saturating_sub(1);
            if newline.is_some() {
                record.reverse();
                return Ok((self.offset + start as u64, oversized));
            }
        }
        record.reverse();
        Ok((0, oversized))
    }

    fn refill(&mut self) -> io::Result<bool> {
        if self.unread > 0 {
            return Ok(true);
        }
        let start = self.offset.saturating_sub(CHUNK as u64);
        let count = usize::try_from(self.offset - start).unwrap_or(CHUNK);
        if count == 0 {
            return Ok(false);
        }
        self.chunk.resize(count, 0);
        let _offset = self.file.seek(SeekFrom::Start(start))?;
        self.file.read_exact(&mut self.chunk)?;
        self.offset = start;
        self.unread = count;
        Ok(true)
    }
}
