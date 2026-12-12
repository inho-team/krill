//! Bounded reading and normalization of Claude and Codex transcripts.

use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use krill_protocol::agent::{ChatEntry, ChatItem};
use krill_protocol::api::AgentKind;
use serde_json::Value;

mod claude;
mod codex;
mod history;

pub use history::read_history;

/// Maximum JSONL line size in bytes, excluding the newline.
pub const MAX_LINE: usize = 1 << 20;
/// Maximum message size in bytes.
pub const MAX_TEXT: usize = 16 * 1024;
/// Maximum tool summary size in bytes.
pub const MAX_SUMMARY: usize = 300;

/// Normalizes a transcript line, omitting malformed, oversized, and unrelated records.
#[must_use]
pub fn parse_line(agent: AgentKind, line: &[u8]) -> Vec<ChatItem> {
    decode(line).map_or_else(Vec::new, |value| items(agent, &value))
}

/// Reads complete transcript lines and maintains a resumable byte cursor.
pub struct Reader {
    path: PathBuf,
    agent: AgentKind,
    offset: u64,
    partial: Vec<u8>,
    oversized: bool,
}

/// Entries available at the current cursor or a notice that the file was shortened.
#[derive(Debug)]
pub enum ReadOutcome {
    /// Normalized entries in transcript order.
    Entries(Vec<ChatEntry>),
    /// The cursor was past the end of the file and has been reset to zero.
    Reset,
}

impl Reader {
    /// Opens a regular transcript file and starts at the supplied byte cursor.
    ///
    /// # Errors
    ///
    /// Returns an error if the path cannot be opened as a regular file.
    pub fn open(path: &Path, agent: AgentKind, from: u64) -> io::Result<Self> {
        drop(open_regular(path)?);
        Ok(Self::at(path, agent, from))
    }

    /// Opens a window at the end of a transcript, starting on a line boundary.
    ///
    /// The boolean indicates that the window reached the start of the file.
    ///
    /// # Errors
    ///
    /// Returns an error if the transcript cannot be opened, positioned, or read.
    pub fn open_tail_window(path: &Path, agent: AgentKind, bytes: u64) -> io::Result<(Self, bool)> {
        let mut file = open_regular(path)?;
        let len = file.metadata()?.len();
        let start = len.saturating_sub(bytes);
        if start == 0 {
            return Ok((Self::at(path, agent, 0), true));
        }
        let _position = file.seek(SeekFrom::Start(start))?;
        let skipped = BufReader::new(file.take(len - start)).skip_until(b'\n')?;
        Ok((Self::at(path, agent, start + skipped as u64), false))
    }

    fn at(path: &Path, agent: AgentKind, from: u64) -> Self {
        Self {
            path: path.to_owned(),
            agent,
            offset: from,
            partial: Vec::new(),
            oversized: false,
        }
    }

    /// Reads complete lines until caught up or at least `limit` entries were produced.
    ///
    /// All items from a single line share a cursor and stay in one batch. If the file
    /// becomes shorter than the saved offset, returns `Reset` before reading from zero.
    ///
    /// # Errors
    ///
    /// Returns an error when the file cannot be opened, positioned, or read.
    pub fn read_available(&mut self, limit: usize) -> io::Result<ReadOutcome> {
        let mut file = open_regular(&self.path)?;
        let len = file.metadata()?.len();
        if len < self.offset {
            self.offset = 0;
            self.partial.clear();
            self.oversized = false;
            return Ok(ReadOutcome::Reset);
        }
        let _position = file.seek(SeekFrom::Start(self.offset))?;
        let mut reader = BufReader::new(file.take(len - self.offset));
        let mut entries = Vec::new();
        while entries.len() < limit && self.read_line(&mut reader)? {
            if !self.oversized
                && let Some(value) = decode(&self.partial)
            {
                let at = value.get("timestamp").and_then(Value::as_str);
                entries.extend(items(self.agent, &value).into_iter().map(|item| ChatEntry {
                    cursor: self.offset,
                    at: at.map(|value| bounded(value, 64)),
                    item,
                }));
            }
            self.partial.clear();
            self.oversized = false;
        }
        Ok(ReadOutcome::Entries(entries))
    }

    /// Reads up to a byte budget and returns the outcome and bytes consumed.
    ///
    /// Partial lines stay buffered up to `MAX_LINE`; oversized lines are skipped.
    pub fn read_available_bounded(&mut self, bytes: u64) -> (io::Result<ReadOutcome>, u64) {
        let from = self.offset;
        let outcome = self.read_within(bytes);
        (outcome, self.offset.saturating_sub(from))
    }

    fn read_within(&mut self, bytes: u64) -> io::Result<ReadOutcome> {
        let mut file = open_regular(&self.path)?;
        let len = file.metadata()?.len();
        if len < self.offset {
            self.offset = 0;
            self.partial.clear();
            self.oversized = false;
            return Ok(ReadOutcome::Reset);
        }
        let _position = file.seek(SeekFrom::Start(self.offset))?;
        let limit = bytes.min(len - self.offset);
        let capacity = usize::try_from(limit.min(8192)).unwrap_or(8192);
        let mut reader = BufReader::with_capacity(capacity, file.take(limit));
        let mut entries = Vec::new();
        // Drain the buffer so every byte read from the file is counted exactly once.
        while self.read_line(&mut reader)? {
            if !self.oversized
                && let Some(value) = decode(&self.partial)
            {
                let at = value.get("timestamp").and_then(Value::as_str);
                entries.extend(items(self.agent, &value).into_iter().map(|item| ChatEntry {
                    cursor: self.offset,
                    at: at.map(|value| bounded(value, 64)),
                    item,
                }));
            }
            self.partial.clear();
            self.oversized = false;
        }
        Ok(ReadOutcome::Entries(entries))
    }

    fn read_line(&mut self, reader: &mut impl BufRead) -> io::Result<bool> {
        loop {
            let bytes = reader.fill_buf()?;
            if bytes.is_empty() {
                return Ok(false);
            }
            let newline = bytes.iter().position(|&byte| byte == b'\n');
            let len = newline.unwrap_or(bytes.len());
            self.append(bytes.get(..len).unwrap_or_default());
            let consumed = len + usize::from(newline.is_some());
            reader.consume(consumed);
            self.offset += consumed as u64;
            if newline.is_some() {
                return Ok(true);
            }
        }
    }

    fn append(&mut self, chunk: &[u8]) {
        if self.oversized {
            return;
        }
        if self.partial.len() + chunk.len() > MAX_LINE {
            self.partial.clear();
            self.oversized = true;
        } else {
            self.partial.extend_from_slice(chunk);
        }
    }
}

fn open_regular(path: &Path) -> io::Result<File> {
    let file = open_file(path)?;
    if !file.metadata()?.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "transcript is not a regular file",
        ));
    }
    Ok(file)
}

#[cfg(unix)]
fn open_file(path: &Path) -> io::Result<File> {
    use nix::fcntl::{OFlag, open};
    use nix::sys::stat::Mode;

    // Inspect the opened file without waiting for a writer if the path is a FIFO.
    let fd = open(
        path,
        OFlag::O_RDONLY | OFlag::O_NONBLOCK | OFlag::O_CLOEXEC,
        Mode::empty(),
    )?;
    Ok(File::from(fd))
}

#[cfg(not(unix))]
fn open_file(path: &Path) -> io::Result<File> {
    if !path.metadata()?.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "transcript is not a regular file",
        ));
    }
    File::open(path)
}

fn decode(line: &[u8]) -> Option<Value> {
    let line = line.strip_suffix(b"\n").unwrap_or(line);
    if line.len() > MAX_LINE {
        return None;
    }
    serde_json::from_slice(line).ok()
}

fn items(agent: AgentKind, value: &Value) -> Vec<ChatItem> {
    match agent {
        AgentKind::Claude => claude::parse(value),
        AgentKind::Codex => codex::parse(value),
    }
    .unwrap_or_default()
}

fn bounded(text: &str, limit: usize) -> String {
    text.get(..text.floor_char_boundary(limit))
        .unwrap_or_default()
        .to_owned()
}

fn text_blocks(value: &Value, limit: usize) -> String {
    if let Some(value) = value.as_str() {
        return bounded(value, limit);
    }
    let mut text = String::new();
    for part in value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|part| part.get("text")?.as_str())
    {
        if text.len() == limit {
            break;
        }
        if !text.is_empty() {
            text.push('\n');
        }
        let remaining = limit - text.len();
        text.push_str(
            part.get(..part.floor_char_boundary(remaining))
                .unwrap_or_default(),
        );
    }
    text
}

fn call(name: &str, summary: &str) -> ChatItem {
    ChatItem::ToolCall {
        name: bounded(name, MAX_SUMMARY),
        summary: bounded(summary, MAX_SUMMARY),
    }
}

fn arguments_summary<'a>(name: &'a str, args: &'a Value) -> &'a str {
    let keys: &[&str] = match name {
        "Bash" | "shell_command" | "exec_command" => &["command", "cmd"],
        "Read" | "Write" | "Edit" | "MultiEdit" | "Glob" | "Grep" | "NotebookEdit"
        | "read_file" | "write_file" | "edit_file" | "list_dir" => {
            &["file_path", "path", "notebook_path"]
        }
        _ => &[],
    };
    keys.iter()
        .find_map(|&key| args.get(key)?.as_str())
        .unwrap_or(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_read_counts_bytes_and_buffers_only_the_current_chunk() {
        let path =
            std::env::temp_dir().join(format!("krill-bounded-read-{}.jsonl", std::process::id()));
        let mut content = vec![b'x'; MAX_LINE + 1];
        let line = br#"{"type":"user","message":{"content":"found"}}"#;
        content.extend(*b"\n");
        content.extend_from_slice(line);
        content.extend(*b"\n");
        std::fs::write(&path, &content).unwrap();
        let mut reader = Reader::open(&path, AgentKind::Claude, 0).unwrap();
        let (batch, bytes) = reader.read_available_bounded(32);
        assert_eq!(bytes, 32);
        assert_empty(batch.unwrap());
        assert!(reader.partial.capacity() <= 32);
        let (batch, bytes) = reader.read_available_bounded(MAX_LINE as u64);
        assert_eq!(bytes, MAX_LINE as u64);
        assert_empty(batch.unwrap());
        let (batch, bytes) = reader.read_available_bounded(4096);
        std::fs::remove_file(path).unwrap();
        assert_eq!(bytes + MAX_LINE as u64 + 32, content.len() as u64);
        assert!(matches!(batch.unwrap(), ReadOutcome::Entries(items)
            if matches!(items.first().map(|item| &item.item),
                Some(ChatItem::Message { text, .. }) if text == "found")));
    }
    fn assert_empty(batch: ReadOutcome) {
        assert!(matches!(batch, ReadOutcome::Entries(items) if items.is_empty()));
    }
}
