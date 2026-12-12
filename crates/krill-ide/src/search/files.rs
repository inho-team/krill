use std::collections::BinaryHeap;
use std::io;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use super::{MAX_FILES, SearchError, is_file, walk, walker};

/// A sorted list of paths relative to a search root.
pub struct FileList {
    /// Paths using slash separators on every platform.
    pub paths: Vec<String>,
    /// Whether more paths matched than fit into the list.
    pub truncated: bool,
}

/// Return the sorted, bounded file paths under a search root.
///
/// # Errors
/// Returns an error if the root does not exist or is not a directory.
pub fn files(root: &Path) -> Result<FileList, SearchError> {
    let mut paths = BinaryHeap::new();
    let mut truncated = false;
    for entry in walk(root, &[], &[])?.filter_map(Result::ok).filter(is_file) {
        let Some(path) = relative_path(entry.path(), root) else {
            continue;
        };
        paths.push(path);
        if paths.len() > MAX_FILES {
            let _omitted = paths.pop();
            truncated = true;
        }
    }
    Ok(FileList {
        paths: paths.into_sorted_vec(),
        truncated,
    })
}

/// Return at most `limit` ignore-aware fuzzy matches, ordered best first.
///
/// Cancellation stops the traversal and leaves the caller responsible for
/// discarding the returned candidates.
///
/// # Errors
/// Returns an error if the root or traversal is invalid or unreadable.
pub fn ranked_files(
    root: &Path,
    query: &str,
    limit: usize,
    cancelled: &AtomicBool,
) -> Result<FileList, SearchError> {
    let query = query.trim().replace('\\', "/").to_lowercase();
    let mut entries = walker(root, &[], &[])?.build();
    let mut matches = BinaryHeap::new();
    let mut truncated = false;
    while !query.is_empty() && !cancelled.load(Ordering::Acquire) {
        let Some(entry) = entries.next() else { break };
        let entry = entry.map_err(io::Error::other)?;
        if let Some(error) = entry.error() {
            return Err(io::Error::other(error.to_string()).into());
        }
        let Some(candidate) = is_file(&entry)
            .then(|| relative_path(entry.path(), root))
            .flatten()
            .and_then(|path| Candidate::new(path, &query))
        else {
            continue;
        };
        if matches.len() < limit {
            matches.push(candidate);
        } else {
            truncated = true;
            if let Some(mut worst) = matches.peek_mut()
                && candidate < *worst
            {
                *worst = candidate;
            }
        }
    }
    Ok(FileList {
        paths: matches
            .into_sorted_vec()
            .into_iter()
            .map(|item| item.path)
            .collect(),
        truncated,
    })
}

#[derive(Eq, Ord, PartialEq, PartialOrd)]
struct Candidate {
    // Lower ranks are better so that the heap holds the worst match at its top.
    rank: (u8, bool, usize, usize),
    path: String,
}

impl Candidate {
    fn new(path: String, query: &str) -> Option<Self> {
        let folded = path.to_lowercase();
        let name = folded.rsplit('/').next()?;
        let name_rank = if query.contains('/') {
            None
        } else {
            rank(name, query, false)
        };
        let rank = name_rank
            .into_iter()
            .chain(rank(&folded, query, true))
            .min()?;
        Some(Self { rank, path })
    }
}

fn rank(text: &str, query: &str, full_path: bool) -> Option<(u8, bool, usize, usize)> {
    if let Some(start) = text.find(query) {
        let tier = if text == query {
            0
        } else if start == 0 {
            1
        } else {
            2
        };
        return Some((tier, full_path, start, text.len()));
    }
    let mut needle = query.chars();
    let mut next = needle.next()?;
    let mut start = None;
    for (offset, character) in text.char_indices() {
        if character == next {
            let start = *start.get_or_insert(offset);
            let Some(character) = needle.next() else {
                let gaps = offset + character.len_utf8() - start - query.len();
                return Some((3, full_path, gaps, start));
            };
            next = character;
        }
    }
    None
}

fn relative_path(path: &Path, root: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?;
    let mut result = String::new();
    for component in relative.components() {
        if !result.is_empty() {
            result.push('/');
        }
        result.push_str(component.as_os_str().to_str()?);
    }
    Some(result)
}
