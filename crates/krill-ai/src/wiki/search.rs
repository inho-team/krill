//! Disposable `SQLite` FTS5 search index over the wiki pages.

use std::fs;
use std::io;
use std::path::Path;
use std::time::UNIX_EPOCH;

use krill_protocol::wiki::Branch;
use rusqlite::{Connection, OptionalExtension as _, Transaction, params};

use super::WikiError;
use super::index::{is_indexed_page, read_indexed_page, visit_page_paths};
use super::page::title_of;

/// Bumped whenever the table layout changes; a mismatch rebuilds the file.
const SCHEMA_VERSION: i64 = 2;
/// Shortest query (in characters) the trigram tokenizer can match.
const MIN_FTS_CHARS: usize = 3;
/// Characters of body text returned as a snippet.
const SNIPPET_CHARS: u32 = 80;

/// One search result.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    /// Page path relative to the wiki root.
    pub path: String,
    /// Page title.
    pub title: String,
    /// Short excerpt of the body around the match.
    pub snippet: String,
    /// Branch containing the matching page.
    pub branch: Branch,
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
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        Ok(Self {
            conn: Self::try_init(path)?,
        })
    }

    fn try_init(path: &Path) -> Result<Connection, rusqlite::Error> {
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "cache_size", -1024)?;
        conn.pragma_update(None, "temp_store", "FILE")?;
        let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version == SCHEMA_VERSION {
            return Ok(conn);
        }
        if version != 0 {
            return Err(rusqlite::Error::InvalidQuery);
        }
        conn.execute_batch(
            "CREATE TABLE pages(branch TEXT NOT NULL, path TEXT NOT NULL, mtime INTEGER NOT NULL, \
                 PRIMARY KEY (branch, path));
             CREATE VIRTUAL TABLE pages_fts USING fts5(title, body, tokenize='trigram');",
        )?;
        conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        Ok(conn)
    }

    /// Re-indexes new and changed shared pages and drops deleted ones.
    ///
    /// Returns the number of pages inserted or updated.
    ///
    /// # Errors
    ///
    /// Returns [`WikiError::Io`] when the wiki cannot be read and
    /// [`WikiError::Index`] on database failure.
    pub fn refresh(&mut self, root: &Path) -> Result<u32, WikiError> {
        self.refresh_branch(&Branch::Shared, root)
    }

    /// Reconciles one branch with its current worktree without loading all pages at once.
    ///
    /// # Errors
    /// Returns an error when the files cannot be read or the index cannot be updated.
    pub fn refresh_branch(&mut self, branch: &Branch, root: &Path) -> Result<u32, WikiError> {
        let branch = branch_key(branch);
        let tx = self.conn.transaction()?;
        tx.execute_batch("CREATE TEMP TABLE seen(path TEXT PRIMARY KEY) WITHOUT ROWID;")?;
        let mut updated = 0u32;
        visit_page_paths(root, |path| {
            let mtime = mtime_of(&root.join(path))?;
            let previous = tx
                .query_row(
                    "SELECT mtime FROM pages WHERE branch = ?1 AND path = ?2",
                    params![branch, path],
                    |row| row.get::<_, i64>(0),
                )
                .optional()?;
            let changed = previous != Some(mtime);
            if !changed || replace_page(&tx, branch, root, path, mtime)? {
                let _rows = tx.execute("INSERT INTO seen VALUES (?1)", [path])?;
                updated = updated.saturating_add(u32::from(changed));
            }
            Ok(())
        })?;
        delete_pages(
            &tx,
            "branch = ?1 AND path NOT IN (SELECT path FROM seen)",
            [branch],
        )?;
        tx.execute_batch("DROP TABLE seen;")?;
        tx.commit()?;
        Ok(updated)
    }

    /// Re-indexes the supplied changed paths, including deletions, in one branch.
    ///
    /// # Errors
    /// Returns an error when the files cannot be read or the index cannot be updated.
    pub fn reindex_paths(
        &mut self,
        branch: &Branch,
        root: &Path,
        paths: &[String],
    ) -> Result<u32, WikiError> {
        let branch = branch_key(branch);
        let tx = self.conn.transaction()?;
        let mut updated = 0u32;
        for path in paths.iter().filter(|path| is_indexed_page(path)) {
            if let Some(mtime) = checked_mtime(root, path)?
                && replace_page(&tx, branch, root, path, mtime)?
            {
                updated = updated.saturating_add(1);
            } else {
                delete_pages(&tx, "branch = ?1 AND path = ?2", [branch, path])?;
            }
        }
        tx.commit()?;
        Ok(updated)
    }

    /// Discards previous search entries for worktrees that are no longer available.
    ///
    /// # Errors
    /// Returns [`WikiError::Index`] on database failure.
    pub fn retain_branches<'a>(
        &mut self,
        branches: impl IntoIterator<Item = &'a Branch>,
    ) -> Result<(), WikiError> {
        let mut array = vec![branch_key(&Branch::Shared)];
        array.extend(branches.into_iter().map(branch_key));
        let keys = serde_json::to_string(&array).map_err(io::Error::other)?;
        let tx = self.conn.transaction()?;
        delete_pages(
            &tx,
            "branch NOT IN (SELECT value FROM json_each(?1))",
            [&keys],
        )?;
        tx.commit()?;
        Ok(())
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
            "SELECT path, title, snippet(pages_fts, 1, '', '', '...', 16), branch FROM pages_fts \
             JOIN pages ON pages.rowid = pages_fts.rowid \
             WHERE pages_fts MATCH ?1 ORDER BY rank, branch, path LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![quoted, limit], hit_from_row)?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    fn search_like(&self, query: &str, limit: u32) -> Result<Vec<Hit>, WikiError> {
        let escaped = query
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        let pattern = format!("%{escaped}%");
        let mut stmt = self.conn.prepare(
            "SELECT path, title, substr(body, max(instr(body, ?3), 1), ?4), branch FROM pages_fts \
             JOIN pages ON pages.rowid = pages_fts.rowid \
             WHERE title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\' \
             ORDER BY branch, path LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![pattern, limit, query, SNIPPET_CHARS], hit_from_row)?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }
}

fn branch_key(branch: &Branch) -> &str {
    match branch {
        Branch::Shared => "",
        Branch::Host { name } => name,
    }
}

fn hit_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Hit> {
    let branch: String = row.get(3)?;
    Ok(Hit {
        path: row.get(0)?,
        title: row.get(1)?,
        snippet: row.get(2)?,
        branch: if branch.is_empty() {
            Branch::Shared
        } else {
            Branch::Host { name: branch }
        },
    })
}

fn replace_page(
    tx: &Transaction<'_>,
    branch: &str,
    root: &Path,
    path: &str,
    mtime: i64,
) -> Result<bool, WikiError> {
    let Some(page) = read_indexed_page(root, path)? else {
        return Ok(false);
    };
    let rowid: i64 = tx.query_row(
        "INSERT INTO pages(branch, path, mtime) VALUES (?1, ?2, ?3) \
         ON CONFLICT (branch, path) DO UPDATE SET mtime = excluded.mtime RETURNING rowid",
        params![branch, path, mtime],
        |row| row.get(0),
    )?;
    let _rows = tx.execute("DELETE FROM pages_fts WHERE rowid = ?1", [rowid])?;
    let _rows = tx.execute(
        "INSERT INTO pages_fts(rowid, title, body) VALUES (?1, ?2, ?3)",
        params![rowid, title_of(&page), page.body],
    )?;
    Ok(true)
}

fn delete_pages<P: rusqlite::Params + Copy>(
    tx: &Transaction<'_>,
    predicate: &str,
    params: P,
) -> Result<(), WikiError> {
    let _rows = tx.execute(
        &format!(
            "DELETE FROM pages_fts WHERE rowid IN (SELECT rowid FROM pages WHERE {predicate})"
        ),
        params,
    )?;
    let _rows = tx.execute(&format!("DELETE FROM pages WHERE {predicate}"), params)?;
    Ok(())
}

fn checked_mtime(root: &Path, path: &str) -> Result<Option<i64>, WikiError> {
    let mut absolute = root.to_path_buf();
    let mut parts = path.split('/').peekable();
    while let Some(part) = parts.next() {
        absolute.push(part);
        let metadata = match absolute.symlink_metadata() {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        if parts.peek().is_none() {
            return metadata.is_file().then(|| mtime(&metadata)).transpose();
        }
        if !metadata.is_dir() {
            return Ok(None);
        }
    }
    Ok(None)
}

/// Returns the file modification time as nanoseconds since the Unix epoch.
fn mtime_of(path: &Path) -> Result<i64, WikiError> {
    mtime(&fs::metadata(path)?)
}

fn mtime(metadata: &fs::Metadata) -> Result<i64, WikiError> {
    let modified = metadata.modified()?;
    let nanos = modified
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_nanos());
    Ok(i64::try_from(nanos).unwrap_or(i64::MAX))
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
        assert_eq!(index.search("%_", 10).expect("escaped"), []);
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
        assert_eq!(index.search("first body", 10).expect("old"), []);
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
        assert_eq!(index.search("removable", 10).expect("search"), []);
    }

    #[test]
    fn quotes_in_query_do_not_error() {
        let root = fixture("quotes");
        write(&root, "a.md", "plain content");
        let mut index = index_for(&root);
        let _count = index.refresh(&root).expect("refresh");
        assert_eq!(index.search("a\"b OR", 10).expect("search"), []);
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
