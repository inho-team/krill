//! Undo and redo steps, with typing grouped into one step until a pause or a caret move.

use std::time::{Duration, Instant};

use super::buffer::Edit;
use super::selection::Selection;

/// A pause in typing longer than this starts a new undo step.
const PAUSE: Duration = Duration::from_secs(1);
/// Undo steps kept; the oldest go first.
const MAX_STEPS: usize = 500;

/// What kind of edit a step holds, for grouping.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum EditKind {
    /// Typed or composed text; consecutive typing groups.
    Typing,
    /// Backspace or Delete; consecutive deleting groups.
    Deleting,
    /// Paste, cut, line break, undo-worthy on its own.
    Other,
}

/// One undoable step: its edits in order and the selection around them.
#[derive(Clone, Debug)]
pub(crate) struct Step {
    pub(crate) edits: Vec<Edit>,
    pub(crate) before: Selection,
    pub(crate) after: Selection,
}

/// Undo and redo stacks.
#[derive(Debug, Default)]
pub(crate) struct History {
    undo: Vec<Step>,
    redo: Vec<Step>,
    /// Kind and time of the newest edit while its step can still grow.
    open: Option<(EditKind, Instant)>,
}

impl History {
    /// Records `edit`, joining it to the newest step when it continues the same typing.
    pub(crate) fn record(
        &mut self,
        edit: Edit,
        kind: EditKind,
        around: (Selection, Selection),
        now: Instant,
    ) {
        self.redo.clear();
        let joins = kind != EditKind::Other
            && self.open.is_some_and(|(last, at)| {
                last == kind && now.saturating_duration_since(at) < PAUSE
            });
        let (before, after) = around;
        match self.undo.last_mut() {
            Some(step) if joins => {
                step.edits.push(edit);
                step.after = after;
            }
            _ => {
                if self.undo.len() >= MAX_STEPS {
                    drop(self.undo.remove(0));
                }
                self.undo.push(Step {
                    edits: vec![edit],
                    before,
                    after,
                });
            }
        }
        self.open = (kind != EditKind::Other).then_some((kind, now));
    }

    /// Records `edits`, applied in this order, as one step of their own.
    pub(crate) fn push(&mut self, edits: Vec<Edit>, around: (Selection, Selection)) {
        self.redo.clear();
        if self.undo.len() >= MAX_STEPS {
            drop(self.undo.remove(0));
        }
        let (before, after) = around;
        self.undo.push(Step {
            edits,
            before,
            after,
        });
        self.open = None;
    }

    /// Ends the open step, so the next edit starts a new one.
    pub(crate) fn seal(&mut self) {
        self.open = None;
    }

    /// Takes the newest step to undo.
    pub(crate) fn undo(&mut self) -> Option<Step> {
        self.open = None;
        self.undo.pop()
    }

    /// Takes the newest undone step to redo.
    pub(crate) fn redo(&mut self) -> Option<Step> {
        self.open = None;
        self.redo.pop()
    }

    /// Keeps an undone step for redo.
    pub(crate) fn undone(&mut self, step: Step) {
        self.redo.push(step);
    }

    /// Keeps a redone step for undo again.
    pub(crate) fn redone(&mut self, step: Step) {
        self.undo.push(step);
    }

    /// Forgets every step, after the text was replaced from the daemon.
    pub(crate) fn clear(&mut self) {
        *self = Self::default();
    }
}
