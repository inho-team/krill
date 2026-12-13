//! Result types of the typed `wiki.*` calls.
//!
//! Required and defaulted fields mirror what the Dart screens do with the old
//! JSON. Statuses, operations and decisions stay wire strings because the
//! screens compare them and ignore values they do not know.

use krill_protocol::wiki::Branch;
use serde::{Deserialize, Deserializer};

/// Which wiki a page belongs to.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum WikiBranch {
    /// Shared wiki pages.
    #[default]
    Shared,
    /// Pages owned by one participating host.
    Host {
        /// Name of the host whose pages are selected.
        name: String,
    },
    /// A branch kind this app does not know; it cannot be sent back.
    #[serde(other)]
    Unknown,
}

impl TryFrom<WikiBranch> for Branch {
    type Error = anyhow::Error;

    fn try_from(branch: WikiBranch) -> anyhow::Result<Self> {
        match branch {
            WikiBranch::Shared => Ok(Self::Shared),
            WikiBranch::Host { name } => Ok(Self::Host { name }),
            WikiBranch::Unknown => Err(anyhow::anyhow!("unknown wiki branch")),
        }
    }
}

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
    /// Wiki containing the page; the shared wiki when the daemon omits it.
    #[serde(default)]
    pub branch: WikiBranch,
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
    /// Current decision: `pending`, `applied`, `excluded`, `conflict` or
    /// `forwarded`.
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
