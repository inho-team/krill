//! Result types of the typed `wiki.*` calls.
//!
//! Required and defaulted fields mirror what the Dart screens do with the old
//! JSON. Statuses, operations and decisions stay wire strings because the
//! screens compare them and ignore values they do not know.

use serde::{Deserialize, Deserializer};

/// One page in the wiki listing.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct WikiPageView {
    /// Wiki-relative page path.
    pub path: String,
    /// Page title.
    pub title: String,
    /// One-line summary.
    pub summary: String,
}

/// The wiki listing.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct WikiListView {
    /// Pages in path order.
    pub pages: Vec<WikiPageView>,
    /// Batch waiting for review, if any.
    pub pending_batch: Option<i64>,
}

/// One search hit.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct WikiHitView {
    /// Wiki-relative page path.
    pub path: String,
    /// Page title.
    pub title: String,
    /// Matching excerpt.
    pub snippet: String,
}

/// A wiki page's content.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct WikiShowView {
    /// Page content, absent when the daemon sent none.
    pub content: Option<String>,
}

/// One change in a wiki batch.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct WikiChangeView {
    /// Wiki-relative page path.
    pub path: String,
    /// `create`, `update` or `delete`; empty when missing.
    #[serde(default)]
    pub op: String,
    /// Current decision: `pending`, `applied`, `excluded` or `conflict`.
    pub decision: Option<String>,
    /// Why the change was proposed.
    pub reason: String,
    /// Unified diff against the current file.
    pub diff: String,
}

/// A note or source the batch proposes to drop.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct WikiDismissedView {
    /// First non-empty line of the note, or the source's name.
    pub first_line: String,
}

fn null_default<'de, D>(deserializer: D) -> Result<Vec<WikiDismissedView>, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Option::deserialize(deserializer)?.unwrap_or_default())
}

/// A wiki change batch under review.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct WikiBatchView {
    /// `pending`, `applied`, `partial` or `rejected`.
    pub status: String,
    /// Changes in the batch.
    pub changes: Vec<WikiChangeView>,
    /// Notes and sources dropped when the batch is approved.
    #[serde(default, deserialize_with = "null_default")]
    pub dismiss: Vec<WikiDismissedView>,
}

/// How applying a batch ended.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct WikiBatchResultView {
    /// Batch state after applying.
    pub status: String,
    /// Number of applied changes.
    pub applied: u32,
    /// Number of excluded changes.
    pub excluded: u32,
    /// Number of conflicting changes.
    pub conflict: u32,
}
