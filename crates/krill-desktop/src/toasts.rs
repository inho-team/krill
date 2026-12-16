//! Short-lived notices in the window corner for agents that start waiting on the user.

use std::collections::{HashMap, VecDeque};
use std::time::Duration;

use krill_client::watch::TrackedTerm;
use krill_protocol::api::{AgentState, TermId};

use crate::model;

/// Most notices shown at once; a new one pushes out the oldest.
pub const LIMIT: usize = 4;

/// How long a notice stays, like the Flutter app's agent notices.
pub const DURATION: Duration = Duration::from_secs(5);
/// Gap between the notices and the window's right edge.
pub const RIGHT: f32 = 12.0;
/// Width of a notice.
pub const WIDTH: f32 = 300.0;
/// Width of the strip at the window's right edge that notices may cover.
pub const COLUMN: f32 = RIGHT + WIDTH;

/// One notice.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Toast {
    /// Identifier used to dismiss it.
    pub id: u64,
    /// First line.
    pub title: String,
    /// Second line.
    pub body: Option<String>,
    /// Terminal shown when the notice is clicked.
    pub term: Option<TermId>,
}

/// The notices on screen, oldest first.
#[derive(Debug, Default)]
pub struct Toasts {
    items: VecDeque<Toast>,
    next_id: u64,
}

impl Toasts {
    /// Shows a notice and returns its identifier.
    pub fn push(&mut self, title: String, body: Option<String>, term: Option<TermId>) -> u64 {
        self.next_id += 1;
        if self.items.len() >= LIMIT {
            drop(self.items.pop_front());
        }
        self.items.push_back(Toast {
            id: self.next_id,
            title,
            body,
            term,
        });
        self.next_id
    }

    /// Removes notice `id`; returns whether it was shown.
    pub fn dismiss(&mut self, id: u64) -> bool {
        let before = self.items.len();
        self.items.retain(|toast| toast.id != id);
        self.items.len() != before
    }

    /// The notices, oldest first.
    pub fn iter(&self) -> impl Iterator<Item = &Toast> {
        self.items.iter()
    }
}

/// Last agent state seen per terminal, to tell when one becomes blocked.
#[derive(Debug, Default)]
pub struct BlockWatch {
    seen: HashMap<TermId, Option<AgentState>>,
    /// Whether a live snapshot was seen; blocks already there at start are not news.
    primed: bool,
}

impl BlockWatch {
    /// Records the states of a live snapshot and returns the terminals that just became
    /// blocked, with their titles. The first snapshot only records.
    pub fn observe(&mut self, terms: &[TrackedTerm]) -> Vec<(TermId, String)> {
        let blocked = |state: Option<AgentState>| state == Some(AgentState::Blocked);
        let fresh = if self.primed {
            terms
                .iter()
                .filter(|term| {
                    model::is_running(term.info.state)
                        && blocked(term.info.status)
                        && !self
                            .seen
                            .get(&term.info.id)
                            .is_some_and(|old| blocked(*old))
                })
                .map(|term| (term.info.id, model::terminal_title(&term.info)))
                .collect()
        } else {
            Vec::new()
        };
        self.seen = terms
            .iter()
            .map(|term| (term.info.id, term.info.status))
            .collect();
        self.primed = true;
        fresh
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::tracked;

    fn with_state(id: TermId, state: Option<AgentState>) -> TrackedTerm {
        let mut term = tracked(id);
        term.info.status = state;
        term
    }

    #[test]
    fn at_most_four_notices_stay() {
        let mut toasts = Toasts::default();
        let first = toasts.push("1".to_owned(), None, None);
        for n in 2..=5 {
            let _: u64 = toasts.push(n.to_string(), None, None);
        }
        let titles: Vec<&str> = toasts.iter().map(|toast| toast.title.as_str()).collect();
        assert_eq!(titles, ["2", "3", "4", "5"]);
        assert!(!toasts.dismiss(first));
    }

    #[test]
    fn only_new_blocks_after_the_first_snapshot_are_reported() {
        let mut watch = BlockWatch::default();
        let start = [
            with_state(1, Some(AgentState::Blocked)),
            with_state(2, None),
        ];
        assert_eq!(watch.observe(&start), []);
        assert_eq!(watch.observe(&start), []);
        let later = [
            with_state(1, Some(AgentState::Blocked)),
            with_state(2, Some(AgentState::Blocked)),
            with_state(3, Some(AgentState::Blocked)),
        ];
        let fresh: Vec<TermId> = watch
            .observe(&later)
            .into_iter()
            .map(|(id, _)| id)
            .collect();
        assert_eq!(fresh, [2, 3]);
        let again = [
            with_state(1, Some(AgentState::Working)),
            with_state(2, None),
        ];
        assert_eq!(watch.observe(&again), []);
        let back = [with_state(1, Some(AgentState::Blocked))];
        assert_eq!(watch.observe(&back).len(), 1);
    }
}
