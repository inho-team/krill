//! Tickets tab model: grouping and wording of the ticket list.
//!
//! The panel entity in [`crate::panel`] asks the daemon for tickets; this module
//! decides how they are grouped, so it can be tested without a daemon.

use krill_protocol::bots::{WirePriority, WireTicket, WireTicketStatus};
use krill_protocol::evidence::Evidence;

use crate::text;
use crate::theme;

/// Most closed tickets listed; older ones stay in the daemon.
pub const MAX_CLOSED: usize = 20;

/// A section of the ticket list.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Group {
    /// Being worked on.
    Working,
    /// Not started.
    Todo,
    /// Waiting on something.
    Blocked,
    /// Done or cancelled.
    Closed,
}

impl Group {
    /// Sections in the order they are listed.
    pub const ALL: [Self; 4] = [Self::Working, Self::Todo, Self::Blocked, Self::Closed];

    /// Section heading.
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::Working => text::panel::GROUP_WORKING.get(),
            Self::Todo => text::panel::GROUP_TODO.get(),
            Self::Blocked => text::panel::GROUP_BLOCKED.get(),
            Self::Closed => text::panel::GROUP_CLOSED.get(),
        }
    }

    const fn of(status: WireTicketStatus) -> Self {
        match status {
            WireTicketStatus::InProgress => Self::Working,
            WireTicketStatus::Open => Self::Todo,
            WireTicketStatus::Blocked => Self::Blocked,
            WireTicketStatus::Done | WireTicketStatus::Cancelled => Self::Closed,
        }
    }
}

/// Splits `tickets` into non-empty sections.
///
/// Open sections put higher priority first, then the most recently updated;
/// the closed section lists the most recently closed, at most [`MAX_CLOSED`].
#[must_use]
pub fn groups(tickets: &[WireTicket]) -> Vec<(Group, Vec<&WireTicket>)> {
    Group::ALL
        .into_iter()
        .filter_map(|group| {
            let mut members: Vec<&WireTicket> = tickets
                .iter()
                .filter(|ticket| Group::of(ticket.status) == group)
                .collect();
            if group == Group::Closed {
                members.sort_by_key(|ticket| {
                    std::cmp::Reverse(ticket.closed_at.unwrap_or(ticket.updated_at))
                });
                members.truncate(MAX_CLOSED);
            } else {
                members.sort_by_key(|ticket| {
                    (
                        std::cmp::Reverse(rank(ticket.priority)),
                        std::cmp::Reverse(ticket.updated_at),
                    )
                });
            }
            (!members.is_empty()).then_some((group, members))
        })
        .collect()
}

const fn rank(priority: WirePriority) -> u8 {
    match priority {
        WirePriority::Low => 0,
        WirePriority::Normal => 1,
        WirePriority::High => 2,
    }
}

/// The priority badge and its color; normal priority shows nothing.
#[must_use]
pub fn priority_badge(priority: WirePriority) -> Option<(&'static str, u32)> {
    match priority {
        WirePriority::High => Some((text::panel::PRIORITY_HIGH.get(), theme::RED_TEXT)),
        WirePriority::Low => Some((text::panel::PRIORITY_LOW.get(), theme::MUTED)),
        WirePriority::Normal => None,
    }
}

/// The evidence badge of a done ticket and its color; other tickets show nothing.
///
/// A done ticket without evidence was closed before evidence was recorded and
/// says so rather than showing nothing.
#[must_use]
pub fn evidence_badge(ticket: &WireTicket) -> Option<(&'static str, u32)> {
    if ticket.status != WireTicketStatus::Done {
        return None;
    }
    Some(match ticket.evidence {
        Some(Evidence::Verified) => (text::panel::EVIDENCE_VERIFIED.get(), theme::GREEN),
        Some(Evidence::Reported) => (text::panel::EVIDENCE_REPORTED.get(), theme::AMBER),
        // Coordinator evidence belongs to tasks; a ticket carrying it was still
        // completed by a person, so it reads like the user's own.
        Some(Evidence::User | Evidence::Coordinator) => {
            (text::panel::EVIDENCE_USER.get(), theme::MUTED)
        }
        None => (text::panel::EVIDENCE_NONE.get(), theme::MUTED),
    })
}

/// Whether the user can still confirm a done ticket.
#[must_use]
pub fn can_confirm(ticket: &WireTicket) -> bool {
    ticket.status == WireTicketStatus::Done && ticket.evidence != Some(Evidence::User)
}

/// The word shown for a cancelled ticket in the closed section.
#[must_use]
pub fn cancelled_note(ticket: &WireTicket) -> Option<&'static str> {
    match ticket.status {
        WireTicketStatus::Cancelled => Some(text::panel::CANCELLED.get()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use krill_protocol::evidence::Evidence;

    fn ticket(
        id: i64,
        status: WireTicketStatus,
        priority: WirePriority,
        updated: i64,
    ) -> WireTicket {
        WireTicket {
            id,
            title: format!("t{id}"),
            body: String::new(),
            status,
            assignee: None,
            created_by: "user".to_owned(),
            due_at: None,
            priority,
            blocked_reason: None,
            watchers: Vec::new(),
            created_at: 0,
            updated_at: updated,
            closed_at: None,
            evidence: None,
        }
    }

    fn ids(members: &[&WireTicket]) -> Vec<i64> {
        members.iter().map(|ticket| ticket.id).collect()
    }

    #[test]
    fn tickets_are_grouped_and_ordered() {
        let tickets = vec![
            ticket(1, WireTicketStatus::Open, WirePriority::Normal, 10),
            ticket(2, WireTicketStatus::Open, WirePriority::High, 1),
            ticket(3, WireTicketStatus::Open, WirePriority::Normal, 20),
            ticket(4, WireTicketStatus::InProgress, WirePriority::Low, 5),
            ticket(5, WireTicketStatus::Done, WirePriority::Normal, 7),
            ticket(6, WireTicketStatus::Cancelled, WirePriority::Normal, 9),
        ];
        let groups = groups(&tickets);
        let labels: Vec<Group> = groups.iter().map(|(group, _)| *group).collect();
        assert_eq!(labels, [Group::Working, Group::Todo, Group::Closed]);
        assert_eq!(ids(&groups[0].1), [4]);
        assert_eq!(ids(&groups[1].1), [2, 3, 1]);
        assert_eq!(ids(&groups[2].1), [6, 5]);
    }

    #[test]
    fn closed_tickets_are_capped() {
        let tickets: Vec<WireTicket> = (0..30)
            .map(|id| ticket(id, WireTicketStatus::Done, WirePriority::Normal, id))
            .collect();
        let groups = groups(&tickets);
        assert_eq!(groups[0].1.len(), MAX_CLOSED);
        assert_eq!(groups[0].1[0].id, 29);
    }

    fn with_evidence(status: WireTicketStatus, evidence: Option<Evidence>) -> WireTicket {
        WireTicket {
            evidence,
            ..ticket(1, status, WirePriority::Normal, 1)
        }
    }

    #[test]
    fn evidence_badge_only_for_done() {
        for status in [
            WireTicketStatus::Open,
            WireTicketStatus::InProgress,
            WireTicketStatus::Blocked,
            WireTicketStatus::Cancelled,
        ] {
            assert_eq!(evidence_badge(&with_evidence(status, None)), None);
        }
        assert!(evidence_badge(&with_evidence(WireTicketStatus::Done, None)).is_some());
    }

    #[test]
    fn evidence_badge_labels() {
        let badge = |evidence| evidence_badge(&with_evidence(WireTicketStatus::Done, evidence));
        assert_eq!(
            badge(Some(Evidence::Verified)),
            Some((text::panel::EVIDENCE_VERIFIED.get(), theme::GREEN))
        );
        assert_eq!(
            badge(Some(Evidence::Reported)),
            Some((text::panel::EVIDENCE_REPORTED.get(), theme::AMBER))
        );
        assert_eq!(
            badge(Some(Evidence::User)),
            Some((text::panel::EVIDENCE_USER.get(), theme::MUTED))
        );
        assert_eq!(
            badge(None),
            Some((text::panel::EVIDENCE_NONE.get(), theme::MUTED))
        );
    }

    #[test]
    fn can_confirm_rules() {
        let done = |evidence| can_confirm(&with_evidence(WireTicketStatus::Done, evidence));
        assert!(done(Some(Evidence::Reported)));
        assert!(done(Some(Evidence::Verified)));
        assert!(done(None));
        assert!(!done(Some(Evidence::User)));
        assert!(!can_confirm(&with_evidence(
            WireTicketStatus::Open,
            Some(Evidence::Reported)
        )));
    }
}
