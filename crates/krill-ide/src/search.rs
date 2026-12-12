//! Ignore-aware file discovery and streamed text search.

use std::ffi::OsStr;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use ignore::overrides::OverrideBuilder;
use ignore::{DirEntry, Walk, WalkBuilder};

mod files;
mod text;

pub use files::{FileList, files, ranked_files};
pub use text::{text, text_with_budget, validate};

/// Maximum number of matches returned by one search.
pub const MAX_HITS: usize = 10_000;
/// Maximum matches in a single batch.
pub const BATCH_HITS: usize = 200;
/// Target duration between nonempty batches while scanning.
pub const BATCH_INTERVAL: Duration = Duration::from_millis(50);
/// Maximum number of Unicode characters in a preview.
pub const PREVIEW_CHARS: usize = 200;
/// Files larger than this are skipped during content searches.
pub const SKIP_FILE_BYTES: u64 = 5 * 1024 * 1024;
/// Default and maximum execution budget for text search.
pub const TEXT_BUDGET: Duration = Duration::from_secs(15);
/// Maximum paths returned by file discovery.
pub const MAX_FILES: usize = 50_000;

/// Filters and matching rules for one text search.
pub struct TextQuery {
    /// Absolute directory to search.
    pub root: PathBuf,
    /// Literal text or regular expression.
    pub query: String,
    /// Interpret the query as a regular expression.
    pub regex: bool,
    /// Match case sensitively.
    pub case: bool,
    /// Require whole-word matches.
    pub word: bool,
    /// Globs that include matching paths.
    pub include: Vec<String>,
    /// Globs that exclude matching paths.
    pub exclude: Vec<String>,
}

/// A failed search setup or read.
#[derive(Debug)]
pub enum SearchError {
    /// Invalid query or file filter.
    Invalid(String),
    /// Underlying filesystem error.
    Io(io::Error),
}

impl From<io::Error> for SearchError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

fn walk(root: &Path, include: &[String], exclude: &[String]) -> Result<Walk, SearchError> {
    Ok(walker(root, include, exclude)?
        .sort_by_file_name(OsStr::cmp)
        .build())
}

fn walker(root: &Path, include: &[String], exclude: &[String]) -> Result<WalkBuilder, SearchError> {
    if !root.metadata()?.is_dir() {
        return Err(SearchError::Invalid(
            "search root must be a directory".into(),
        ));
    }
    let mut globs = OverrideBuilder::new(root);
    for pattern in include {
        let _builder = globs.add(pattern).map_err(|error| invalid_glob(&error))?;
    }
    for pattern in exclude {
        let _builder = globs
            .add(&format!("!{pattern}"))
            .map_err(|error| invalid_glob(&error))?;
    }
    let mut builder = WalkBuilder::new(root);
    let _builder = builder
        .hidden(false)
        .git_ignore(true)
        .require_git(false)
        .filter_entry(|entry| entry.depth() == 0 || !git_metadata(entry.file_name()))
        .overrides(globs.build().map_err(|error| invalid_glob(&error))?);
    Ok(builder)
}

fn git_metadata(name: &OsStr) -> bool {
    name.eq_ignore_ascii_case(".git")
}

fn invalid_glob(error: &ignore::Error) -> SearchError {
    SearchError::Invalid(error.to_string())
}

fn is_file(entry: &DirEntry) -> bool {
    entry.file_type().is_some_and(|kind| kind.is_file())
}
