//! Shared space, tab, and split layout.

use std::collections::HashSet;
use std::io::{self, Write};

use serde::{Deserialize, Serialize};

use crate::api::TermId;

/// Reads the current layout.
pub const LAYOUT_GET: &str = "layout.get";
/// Replaces the layout if its revision is current.
pub const LAYOUT_SET: &str = "layout.set";
/// Replaces the layout and records a retryable terminal placement or close.
pub const LAYOUT_TERMINAL_SET: &str = "layout.terminal_set";
/// Maximum number of spaces.
pub const MAX_SPACES: usize = 64;
/// Maximum number of tabs in a space.
pub const MAX_TABS: usize = 32;
/// Maximum number of panes in a tab.
pub const MAX_PANES: usize = 16;
const MAX_DEPTH: usize = 8;
const MAX_ID_BYTES: usize = 64;
const MAX_PATH_BYTES: usize = 4096;
const MAX_NAME_CHARS: usize = 80;
const MAX_LAYOUT_BYTES: usize = 256 << 10;

/// A shared layout and its database revision.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct Layout {
    /// Zero for a new layout, incremented after each replacement.
    pub rev: u64,
    /// Spaces in display order.
    pub spaces: Vec<Space>,
}

/// The tabs for one project folder.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Space {
    /// Stable space identifier.
    pub id: String,
    /// User-facing space name.
    pub name: String,
    /// Project folder.
    pub path: String,
    /// Managed worktree identifier, if any.
    pub worktree: Option<i64>,
    /// Tabs in display order.
    pub tabs: Vec<Tab>,
}

/// A group of panes with a shared split tree.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Tab {
    /// Stable tab identifier.
    pub id: String,
    /// Optional user-facing tab title.
    pub title: Option<String>,
    /// Root of the split tree.
    pub root: Node,
}

/// A pane or a split between two nodes.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Node {
    /// A pane with an optional terminal, including terminals that have exited.
    Pane {
        /// Terminal shown in this pane.
        term: Option<TermId>,
    },
    /// A pair of children with a shared axis.
    Split {
        /// Direction along which the children are laid out.
        dir: SplitDir,
        /// Fraction assigned to the first child.
        ratio: f32,
        /// First child.
        a: Box<Node>,
        /// Second child.
        b: Box<Node>,
    },
}

/// Direction of a split.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SplitDir {
    /// Children are side by side.
    Row,
    /// Children are stacked vertically.
    Column,
}

/// A conditional replacement of the layout.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct LayoutSetParams {
    /// Revision read by the caller before editing.
    pub expect_rev: u64,
    /// Complete replacement document.
    pub spaces: Vec<Space>,
}

/// A layout write for the same action as a receipted terminal launch or tab/pane close.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TerminalLayoutSetParams {
    /// Conditional replacement.
    #[serde(flatten)]
    pub layout: LayoutSetParams,
    /// Stable ID of this action, also used for `run` when opening a terminal.
    pub request_id: String,
    /// The launched terminal to place. Omit to close terminals removed from the layout.
    pub terminal: Option<TermId>,
}

/// Current shared layout and terminal closes that are still awaiting confirmation.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TerminalLayoutResult {
    /// The layout as of this write or replay.
    #[serde(flatten)]
    pub layout: Layout,
    /// Terminals removed from the layout by this request that still need to exit.
    pub pending_closes: Vec<TermId>,
}

/// A layout violates a structural limit.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct LayoutError(&'static str);

impl std::fmt::Display for LayoutError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

impl std::error::Error for LayoutError {}

impl Layout {
    /// Lists all terminal IDs currently referenced by the document.
    pub fn terminals(&self) -> HashSet<TermId> {
        let mut terminals = HashSet::new();
        for tab in self.spaces.iter().flat_map(|space| &space.tabs) {
            tab.root.collect_terminals(&mut terminals);
        }
        terminals
    }

    /// Validates identifiers, field sizes, split tree limits, and serialized size.
    ///
    /// # Errors
    ///
    /// Returns the first violated limit or a duplicate identifier error.
    pub fn validate(&self) -> Result<(), LayoutError> {
        if self.spaces.len() > MAX_SPACES {
            return Err(LayoutError("too many spaces"));
        }
        let mut spaces = HashSet::new();
        for space in &self.spaces {
            if space.id.len() > MAX_ID_BYTES || space.path.len() > MAX_PATH_BYTES {
                return Err(LayoutError("space id or path is too long"));
            }
            if !spaces.insert(&space.id) {
                return Err(LayoutError("duplicate space id"));
            }
            if !(1..=MAX_NAME_CHARS).contains(&space.name.chars().take(MAX_NAME_CHARS + 1).count())
            {
                return Err(LayoutError("space name must contain 1 to 80 characters"));
            }
            if space.tabs.len() > MAX_TABS {
                return Err(LayoutError("too many tabs"));
            }
        }
        let mut tabs = HashSet::new();
        for tab in self.spaces.iter().flat_map(|space| &space.tabs) {
            if tab.id.len() > MAX_ID_BYTES
                || tab.title.as_ref().is_some_and(|title| {
                    title.chars().take(MAX_NAME_CHARS + 1).count() > MAX_NAME_CHARS
                })
            {
                return Err(LayoutError("tab id or title is too long"));
            }
            if !tabs.insert(&tab.id) {
                return Err(LayoutError("duplicate tab id"));
            }
            if tab.root.panes(1)? > MAX_PANES {
                return Err(LayoutError("too many panes"));
            }
        }
        serde_json::to_writer(LayoutBudget(MAX_LAYOUT_BYTES), self)
            .map_err(|_| LayoutError("layout exceeds 256 KiB"))
    }
}

struct LayoutBudget(usize);

impl Write for LayoutBudget {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0 = self
            .0
            .checked_sub(bytes.len())
            .ok_or_else(|| io::Error::other("layout exceeds 256 KiB"))?;
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Node {
    fn collect_terminals(&self, terminals: &mut HashSet<TermId>) {
        match self {
            Self::Pane { term } => terminals.extend(term),
            Self::Split { a, b, .. } => {
                a.collect_terminals(terminals);
                b.collect_terminals(terminals);
            }
        }
    }

    fn panes(&self, depth: usize) -> Result<usize, LayoutError> {
        if depth > MAX_DEPTH {
            return Err(LayoutError("split tree is too deep"));
        }
        match self {
            Self::Pane { .. } => Ok(1),
            Self::Split { ratio, a, b, .. } => {
                if !(0.1..=0.9).contains(ratio) {
                    return Err(LayoutError("split ratio must be between 0.1 and 0.9"));
                }
                Ok(a.panes(depth + 1)? + b.panes(depth + 1)?)
            }
        }
    }
}
