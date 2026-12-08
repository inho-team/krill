//! Per-terminal status and acknowledgement tracking.

use std::collections::BTreeMap;

use super::{AgentState, BlockedKind, Report, ReportedState};

/// The latest root report and acknowledgement for one terminal.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TermStatus {
    /// The state from the latest report, including a clear.
    pub reported: ReportedState,
    /// The latest root report's sequence number, starting at one.
    pub seq: u64,
    /// The highest acknowledged sequence number, or zero before any acknowledgement.
    pub seen_seq: u64,
    /// The action requested by the latest blocked report, if supplied.
    pub kind: Option<BlockedKind>,
    /// The program name from the latest report, if supplied.
    pub app: Option<String>,
    /// The current user-visible status, if any.
    pub display: Option<AgentState>,
}

impl TermStatus {
    fn update_display(&mut self, term: u32) -> Option<StatusEvent> {
        let display = match self.reported {
            ReportedState::Working => Some(AgentState::Working),
            ReportedState::Blocked | ReportedState::Error => Some(AgentState::Blocked),
            ReportedState::Done if self.seen_seq < self.seq => Some(AgentState::Done),
            ReportedState::Done | ReportedState::Idle => Some(AgentState::Idle),
            ReportedState::Clear => None,
        };
        let previous = std::mem::replace(&mut self.display, display);
        (display != previous).then_some(StatusEvent {
            term,
            seq: self.seq,
            display,
        })
    }
}

/// A change to the displayed status of a terminal.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct StatusEvent {
    /// The terminal whose display changed.
    pub term: u32,
    /// The latest report sequence for this terminal at the time of the change.
    pub seq: u64,
    /// The new display, or `None` if the status was cleared or removed.
    pub display: Option<AgentState>,
}

/// Tracks the latest root report for each terminal.
#[derive(Default)]
pub struct Book {
    terms: BTreeMap<u32, TermStatus>,
}

impl Book {
    /// Records a root report and returns an event if the display changes.
    ///
    /// Every root report advances the terminal's sequence, including repeats
    /// and clears. Reports with a child identifier are ignored.
    pub fn report(&mut self, term: u32, report: Report) -> Option<StatusEvent> {
        if report.id.is_some() {
            return None;
        }

        let status = self.terms.entry(term).or_insert(TermStatus {
            reported: ReportedState::Clear,
            seq: 0,
            seen_seq: 0,
            kind: None,
            app: None,
            display: None,
        });
        status.reported = report.state;
        status.seq += 1;
        status.kind = match report.state {
            ReportedState::Blocked => report.kind,
            _ => None,
        };
        status.app = report.app;
        status.update_display(term)
    }

    /// Acknowledges reports through the supplied sequence and emits a display change.
    ///
    /// Acknowledgements for unknown terminals are ignored. For known terminals
    /// the sequence is capped at the latest report, and older acknowledgements
    /// cannot decrease the acknowledged sequence.
    pub fn ack(&mut self, term: u32, seq: u64) -> Option<StatusEvent> {
        let status = self.terms.get_mut(&term)?;
        status.seen_seq = status.seen_seq.max(seq.min(status.seq));
        status.update_display(term)
    }

    /// Removes a terminal's status and emits a clearing event if it was visible.
    pub fn exited(&mut self, term: u32) -> Option<StatusEvent> {
        let status = self.terms.remove(&term)?;
        status.display.is_some().then_some(StatusEvent {
            term,
            seq: status.seq,
            display: None,
        })
    }

    /// Returns the terminal's latest record, including cleared records.
    pub fn get(&self, term: u32) -> Option<&TermStatus> {
        self.terms.get(&term)
    }

    /// Copies the current records in ascending terminal ID order.
    pub fn snapshot(&self) -> Vec<(u32, TermStatus)> {
        self.terms
            .iter()
            .map(|(&term, status)| (term, status.clone()))
            .collect()
    }
}
