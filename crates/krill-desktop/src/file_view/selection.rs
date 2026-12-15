//! The caret and the selection it extends.

use super::buffer::{Pos, ordered};

/// A selection from `anchor` to `head`; the caret is at `head`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Selection {
    /// The end that stays put while the selection is extended.
    pub(crate) anchor: Pos,
    /// The end that moves; the caret.
    pub(crate) head: Pos,
    /// Display column kept across up and down moves through shorter lines.
    pub(crate) goal: Option<usize>,
}

impl Selection {
    /// A caret at `pos` with nothing selected.
    pub(crate) const fn caret(pos: Pos) -> Self {
        Self {
            anchor: pos,
            head: pos,
            goal: None,
        }
    }

    /// Whether nothing is selected.
    pub(crate) fn is_empty(&self) -> bool {
        self.anchor == self.head
    }

    /// The selected range in text order.
    pub(crate) fn range(&self) -> (Pos, Pos) {
        ordered(self.anchor, self.head)
    }
}
