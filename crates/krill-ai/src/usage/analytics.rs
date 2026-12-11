//! Incremental index of token, tool, and hook usage from agent session logs.
//!
//! The index is a rebuildable cache: deleting its file only costs a full re-read.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use krill_protocol::usage::{StatsParams, StatsRow, UsageProvider};
use rusqlite::Connection;

mod parse;
mod query;
mod store;

use parse::{FileScan, Pending, Totals};

/// A session log file and the agent that wrote it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Source {
    /// Agent whose format the file uses.
    pub agent: UsageProvider,
    /// Log file path.
    pub path: PathBuf,
    /// Size when listed.
    pub size: u64,
}

/// Index database of aggregated usage.
pub struct Analytics {
    conn: Connection,
}

impl Analytics {
    /// Opens or creates the index at `path`.
    ///
    /// # Errors
    ///
    /// Returns an error if the database cannot be opened or its schema created.
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        let conn = Connection::open(path)?;
        store::init(&conn)?;
        Ok(Self { conn })
    }

    /// Lists `*.jsonl` logs under Claude's projects and Codex's sessions directories.
    #[must_use]
    pub fn sources(claude_projects: &Path, codex_sessions: &Path) -> Vec<Source> {
        let mut sources = Vec::new();
        for (agent, root) in [
            (UsageProvider::Claude, claude_projects),
            (UsageProvider::Codex, codex_sessions),
        ] {
            walk(root, &mut |path, size| {
                sources.push(Source {
                    agent,
                    path: path.to_path_buf(),
                    size,
                });
            });
        }
        sources
    }

    /// Keeps only sources that grew since they were last indexed.
    ///
    /// # Errors
    ///
    /// Returns an error if the index cannot be read.
    pub fn stale(&self, sources: Vec<Source>) -> rusqlite::Result<Vec<Source>> {
        let offsets = store::offsets(&self.conn)?;
        Ok(sources
            .into_iter()
            .filter(|source| {
                offsets
                    .get(&source.path.to_string_lossy().into_owned())
                    .is_none_or(|&offset| source.size > offset)
            })
            .collect())
    }

    /// Reads a source from its saved offset and records the increments and the new offset together.
    ///
    /// # Errors
    ///
    /// Returns an error if the file cannot be read or the index cannot be written.
    pub fn index(&mut self, source: &Source) -> io::Result<()> {
        let key = source.path.to_string_lossy().into_owned();
        let (offset, mut context) = store::file(&self.conn, &key).map_err(io::Error::other)?;
        let mut pending: BTreeMap<String, Pending> =
            store::pending(&self.conn, &key).map_err(io::Error::other)?;
        let mut totals = Totals::default();
        let end = {
            let mut scan = FileScan {
                agent: source.agent,
                context: &mut context,
                pending: &mut pending,
                totals: &mut totals,
            };
            read_lines(&source.path, offset, |line| scan.line(line))?
        };
        store::commit(
            &mut self.conn,
            &store::Commit {
                path: &key,
                agent: source.agent,
                offset: end,
                context: &context,
                pending: &pending,
                totals: &totals,
            },
        )
        .map_err(io::Error::other)
    }

    /// Aggregates indexed usage.
    ///
    /// `today` is the current day in the requested time zone, as days since the Unix epoch.
    ///
    /// # Errors
    ///
    /// Returns an error for an unsupported grouping, a malformed date, or a database failure.
    pub fn query(&self, params: &StatsParams, today: i64) -> Result<Vec<StatsRow>, String> {
        query::run(&self.conn, params, today)
    }
}

/// Calls `line` for each complete line after `offset` and returns the offset after the last one.
fn read_lines(path: &Path, offset: u64, mut line: impl FnMut(&str)) -> io::Result<u64> {
    let mut file = File::open(path)?;
    let length = file.metadata()?.len();
    // A file that shrank was rewritten; keep its earlier counts and skip to the new end.
    if offset > length {
        return Ok(length);
    }
    let start = offset;
    let _position = file.seek(SeekFrom::Start(start))?;
    let mut reader = BufReader::new(file);
    let mut position = start;
    let mut buffer = Vec::new();
    loop {
        buffer.clear();
        let read = reader.read_until(b'\n', &mut buffer)?;
        // An unterminated last line may still be written; read it next time.
        if read == 0 || buffer.last() != Some(&b'\n') {
            return Ok(position);
        }
        position += u64::try_from(read).unwrap_or(0);
        line(&String::from_utf8_lossy(&buffer));
    }
}

fn walk(dir: &Path, found: &mut impl FnMut(&Path, u64)) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            walk(&path, found);
        } else if kind.is_file() && path.extension().is_some_and(|ext| ext == "jsonl") {
            let size = entry.metadata().map_or(0, |metadata| metadata.len());
            found(&path, size);
        }
    }
}

#[cfg(test)]
mod tests;
