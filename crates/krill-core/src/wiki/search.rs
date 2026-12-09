//! Disposable `SQLite` FTS5 search index over the wiki pages.

use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

use rusqlite::{Connection, params};

use super::WikiError;
use super::page::{scan, title_of};

/// Bumped whenever the table layout changes; a mismatch rebuilds the file.
const SCHEMA_VERSION: i64 = 1;
/// Shortest query (in characters) the trigram tokenizer can match.
const MIN_FTS_CHARS: usize = 3;
/// Characters of body text returned as a snippet.
const SNIPPET_CHARS: usize = 80;

/// One search result.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    /// Page path relative to the wiki root.
    pub path: String,
    /// Page title.
    pub title: String,
    /// Short excerpt of the body around the match.
    pub snippet: String,
}

/// Search index backed by one `SQLite` connection.
pub struct SearchIndex {
    conn: Connection,
}

impl SearchIndex {
    /// Opens the index at `path`, creating or rebuilding it as needed.
    ///
    /// A file with a different schema version (or one `SQLite` cannot read)
    /// is deleted and recreated, since the index is disposable.
    ///
    /// # Errors
    ///
    /// Returns [`WikiError::Index`] on database failure and
    /// [`WikiError::Io`] when the stale file cannot be removed.
    pub fn open(path: &Path) -> Result<Self, WikiError> {
        if let Ok(conn) = Self::try_init(path) {
            return Ok(Self { conn });
        }
        match fs::remove_file(path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        Ok(Self {
            conn: Self::try_init(path)?,
        })
    }

    fn try_init(path: &Path) -> Result<Connection, rusqlite::Error> {
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "cache_size", -1024)?;
        let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version == SCHEMA_VERSION {
            return Ok(conn);
        }
        if version != 0 {
            return Err(rusqlite::Error::InvalidQuery);
        }
        conn.execute_batch(
            "CREATE TABLE pages(path TEXT PRIMARY KEY, mtime INTEGER NOT NULL, \
                 title TEXT NOT NULL, summary TEXT NOT NULL);
             CREATE VIRTUAL TABLE pages_fts USING fts5(path UNINDEXED, title, body, \
                 tokenize='trigram');",
        )?;
        conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        Ok(conn)
    }

    /// Re-indexes new and changed pages and drops deleted ones.
    ///
    /// Returns the number of pages inserted or updated.
    ///
    /// # Errors
    ///
    /// Returns [`WikiError::Io`] when the wiki cannot be read and
    /// [`WikiError::Index`] on database failure.
    pub fn refresh(&mut self, root: &Path) -> Result<u32, WikiError> {
        let pages = scan(root)?;
        let mut stored: HashMap<String, i64> = HashMap::new();
        {
            let mut stmt = self.conn.prepare("SELECT path, mtime FROM pages")?;
            let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
            for row in rows {
                let (path, mtime) = row?;
                let _prior = stored.insert(path, mtime);
            }
        }
        let tx = self.conn.transaction()?;
        let mut updated = 0u32;
        for page in &pages {
            let mtime = mtime_of(&root.join(&page.path))?;
            let previous = stored.remove(&page.path);
            if previous == Some(mtime) {
                continue;
            }
            let title = title_of(page);
            let summary = page
                .front
                .as_ref()
                .map_or("", |front| front.summary.as_str());
            if previous.is_some() {
                let _rows = tx.execute("DELETE FROM pages_fts WHERE path = ?1", [&page.path])?;
            }
            let _rows = tx.execute(
                "INSERT OR REPLACE INTO pages(path, mtime, title, summary) VALUES (?1, ?2, ?3, ?4)",
                params![page.path, mtime, title, summary],
            )?;
            let _rows = tx.execute(
                "INSERT INTO pages_fts(path, title, body) VALUES (?1, ?2, ?3)",
                params![page.path, title, page.body],
            )?;
            updated = updated.saturating_add(1);
        }
        for path in stored.keys() {
            let _rows = tx.execute("DELETE FROM pages_fts WHERE path = ?1", [path])?;
            let _rows = tx.execute("DELETE FROM pages WHERE path = ?1", [path])?;
        }
        tx.commit()?;
        Ok(updated)
    }

    /// Searches titles and bodies, returning at most `limit` hits.
    ///
    /// Queries of three or more characters use FTS5; shorter ones fall back
    /// to a substring scan because the trigram tokenizer cannot match them.
    ///
    /// # Errors
    ///
    /// Returns [`WikiError::Index`] on database failure.
    pub fn search(&self, query: &str, limit: u32) -> Result<Vec<Hit>, WikiError> {
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        if query.chars().count() >= MIN_FTS_CHARS {
            self.search_fts(query, limit)
        } else {
            self.search_like(query, limit)
        }
    }

    fn search_fts(&self, query: &str, limit: u32) -> Result<Vec<Hit>, WikiError> {
        let quoted = format!("\"{}\"", query.replace('"', "\"\""));
        let mut stmt = self.conn.prepare(
            "SELECT path, title, snippet(pages_fts, 2, '', '', '...', 16) FROM pages_fts \
             WHERE pages_fts MATCH ?1 ORDER BY rank LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![quoted, limit], |row| {
            Ok(Hit {
                path: row.get(0)?,
                title: row.get(1)?,
                snippet: row.get(2)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    fn search_like(&self, query: &str, limit: u32) -> Result<Vec<Hit>, WikiError> {
        let escaped = query
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        let pattern = format!("%{escaped}%");
        let mut stmt = self.conn.prepare(
            "SELECT path, title, body FROM pages_fts \
             WHERE title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\' \
             ORDER BY path LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![pattern, limit], |row| {
            let body: String = row.get(2)?;
            Ok(Hit {
                path: row.get(0)?,
                title: row.get(1)?,
                snippet: excerpt(&body, query),
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }
}

/// Returns the file modification time as nanoseconds since the Unix epoch.
fn mtime_of(path: &Path) -> Result<i64, WikiError> {
    let modified = fs::metadata(path)?.modified()?;
    let nanos = modified
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_nanos());
    Ok(i64::try_from(nanos).unwrap_or(i64::MAX))
}

/// Cuts a snippet that starts at the first occurrence of `query` in `body`.
fn excerpt(body: &str, query: &str) -> String {
    let start = body.find(query).unwrap_or(0);
    body.get(start..)
        .unwrap_or(body)
        .chars()
        .take(SNIPPET_CHARS)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{Duration, SystemTime};

    fn fixture(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("krill-wiki-search-{name}-{}", std::process::id()));
        fs::remove_dir_all(&root).unwrap_or(());
        fs::create_dir_all(root.join("pages")).expect("pages dir");
        root
    }

    fn write(root: &Path, name: &str, text: &str) {
        fs::write(root.join("pages").join(name), text).expect("write page");
    }

    fn index_for(root: &Path) -> SearchIndex {
        SearchIndex::open(&root.join("index.db")).expect("open")
    }

    #[test]
    fn korean_trigram_query_finds_page() {
        let root = fixture("trigram");
        write(&root, "a.md", "맥미니에서 데몬을 돌린다");
        let mut index = index_for(&root);
        assert_eq!(index.refresh(&root).expect("refresh"), 1);
        let hits = index.search("맥미니", 10).expect("search");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].path, "pages/a.md");
        assert_eq!(hits[0].title, "a");
    }

    #[test]
    fn two_char_korean_query_finds_page() {
        let root = fixture("short");
        write(&root, "a.md", "맥미니에서 데몬을 돌린다");
        let mut index = index_for(&root);
        let _count = index.refresh(&root).expect("refresh");
        let hits = index.search("데몬", 10).expect("search");
        assert_eq!(hits.len(), 1);
        assert!(hits[0].snippet.starts_with("데몬"));
        assert!(index.search("%_", 10).expect("escaped").is_empty());
    }

    #[test]
    fn refresh_only_touches_changed_files() {
        let root = fixture("changed");
        write(&root, "a.md", "first body text");
        let mut index = index_for(&root);
        assert_eq!(index.refresh(&root).expect("first"), 1);
        assert_eq!(index.refresh(&root).expect("second"), 0);
        write(&root, "a.md", "second body text");
        let file = fs::File::options()
            .write(true)
            .open(root.join("pages/a.md"))
            .expect("open page");
        file.set_modified(SystemTime::now() + Duration::from_secs(5))
            .expect("set mtime");
        assert_eq!(index.refresh(&root).expect("third"), 1);
        assert!(index.search("first body", 10).expect("old").is_empty());
        assert_eq!(index.search("second body", 10).expect("new").len(), 1);
    }

    #[test]
    fn deleted_page_leaves_index() {
        let root = fixture("deleted");
        write(&root, "a.md", "removable content");
        let mut index = index_for(&root);
        let _count = index.refresh(&root).expect("refresh");
        fs::remove_file(root.join("pages/a.md")).expect("remove");
        let _count = index.refresh(&root).expect("refresh again");
        assert!(index.search("removable", 10).expect("search").is_empty());
    }

    #[test]
    fn quotes_in_query_do_not_error() {
        let root = fixture("quotes");
        write(&root, "a.md", "plain content");
        let mut index = index_for(&root);
        let _count = index.refresh(&root).expect("refresh");
        assert!(index.search("a\"b OR", 10).expect("search").is_empty());
    }

    #[test]
    fn schema_mismatch_rebuilds_file() {
        let root = fixture("schema");
        let db = root.join("index.db");
        {
            let conn = Connection::open(&db).expect("raw open");
            conn.execute_batch("CREATE TABLE junk(x); PRAGMA user_version = 99;")
                .expect("junk schema");
        }
        write(&root, "a.md", "rebuilt content");
        let mut index = SearchIndex::open(&db).expect("open");
        let _count = index.refresh(&root).expect("refresh");
        assert_eq!(index.search("rebuilt", 10).expect("search").len(), 1);
    }
}
