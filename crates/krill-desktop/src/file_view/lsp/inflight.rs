//! Which language server requests of a view are still wanted.
//!
//! One request of each kind is current. Starting another of the same kind
//! supersedes it: its daemon identifier is handed back for `lsp.cancel`, and its
//! answer, should it still come, no longer matches the current ticket.

use std::time::Duration;

/// What a request is for; each kind has at most one current request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    /// The first request after opening, which tells whether a server exists.
    Probe,
    Hover,
    Completion,
    /// `completionItem/resolve` of the selected completion.
    Resolve,
    Definition,
}

impl Kind {
    const ALL: [Self; 5] = [
        Self::Probe,
        Self::Hover,
        Self::Completion,
        Self::Resolve,
        Self::Definition,
    ];

    fn slot(self) -> usize {
        match self {
            Self::Probe => 0,
            Self::Hover => 1,
            Self::Completion => 2,
            Self::Resolve => 3,
            Self::Definition => 4,
        }
    }

    /// How long the daemon may take; a starting server answers the probe late.
    pub(crate) fn timeout(self) -> Duration {
        Duration::from_secs(match self {
            Self::Probe => 120,
            Self::Hover | Self::Completion => 15,
            Self::Resolve => 5,
            Self::Definition => 30,
        })
    }
}

/// The current request of each kind: its ticket and daemon identifier.
#[derive(Debug, Default)]
pub(crate) struct Inflight {
    slots: [Option<(u64, String)>; 5],
    next: u64,
}

impl Inflight {
    /// Makes request `id` the current one of `kind`.
    ///
    /// Returns its ticket and the identifier of the request it supersedes, to cancel.
    pub(crate) fn begin(&mut self, kind: Kind, id: String) -> (u64, Option<String>) {
        self.next += 1;
        let ticket = self.next;
        let old = self
            .slots
            .get_mut(kind.slot())
            .and_then(|slot| slot.replace((ticket, id)));
        (ticket, old.map(|(_, id)| id))
    }

    /// Ends request `ticket` of `kind`; returns whether it was still the current one.
    pub(crate) fn finish(&mut self, kind: Kind, ticket: u64) -> bool {
        let Some(slot) = self.slots.get_mut(kind.slot()) else {
            return false;
        };
        if slot.as_ref().is_some_and(|(current, _)| *current == ticket) {
            *slot = None;
            return true;
        }
        false
    }

    /// Drops the current request of `kind`; returns its identifier to cancel.
    pub(crate) fn cancel(&mut self, kind: Kind) -> Option<String> {
        self.slots
            .get_mut(kind.slot())
            .and_then(Option::take)
            .map(|(_, id)| id)
    }

    /// Drops every current request; returns their identifiers to cancel.
    pub(crate) fn cancel_all(&mut self) -> Vec<String> {
        Kind::ALL
            .into_iter()
            .filter_map(|kind| self.cancel(kind))
            .collect()
    }

    /// Whether a request of `kind` is waiting for its answer.
    pub(crate) fn busy(&self, kind: Kind) -> bool {
        self.slots.get(kind.slot()).is_some_and(Option::is_some)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 새_요청은_같은_종류의_앞_요청을_대신한다() {
        let mut inflight = Inflight::default();
        let (first, old) = inflight.begin(Kind::Hover, "a".to_owned());
        assert_eq!(old, None);
        let (second, old) = inflight.begin(Kind::Hover, "b".to_owned());
        assert_eq!(old.as_deref(), Some("a"));
        // The superseded answer is dropped; the current one is taken once.
        assert!(!inflight.finish(Kind::Hover, first));
        assert!(inflight.busy(Kind::Hover));
        assert!(inflight.finish(Kind::Hover, second));
        assert!(!inflight.finish(Kind::Hover, second));
        assert!(!inflight.busy(Kind::Hover));
    }

    #[test]
    fn 종류가_다르면_서로_대신하지_않고_모두_취소할_수_있다() {
        let mut inflight = Inflight::default();
        let (hover, _) = inflight.begin(Kind::Hover, "h".to_owned());
        let (_, old) = inflight.begin(Kind::Completion, "c".to_owned());
        assert_eq!(old, None);
        assert_eq!(inflight.cancel(Kind::Completion).as_deref(), Some("c"));
        assert_eq!(inflight.cancel(Kind::Completion), None);
        let _definition = inflight.begin(Kind::Definition, "d".to_owned());
        let mut ids = inflight.cancel_all();
        ids.sort();
        assert_eq!(ids, ["d", "h"]);
        assert!(!inflight.finish(Kind::Hover, hover));
    }
}
