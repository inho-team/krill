//! Selection of outgoing refs, outbox items and retry times.

use std::collections::{BTreeMap, BTreeSet};

use krill_protocol::sync::RefTip;

use super::format::ResolvedFile;
use super::rules::{MAIN_REF, RefKind};

/// Inputs to the outgoing Git bundle.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct SendPlan {
    /// Names of local refs to send.
    pub refs: Vec<String>,
    /// Peer commit IDs present in the local repository, excluded from the bundle.
    pub not: Vec<String>,
}

/// Selects shared ref tips missing on the peer and commits it already has.
///
/// An unknown peer tip normally delays sending that ref. Main is sent in that
/// case so the receiver can detect an epoch takeover or a split. Once the peer
/// tip is known locally, the ancestor test also stops repeats after a split.
pub fn to_send(
    mine: &[RefTip],
    theirs: &[RefTip],
    have: impl Fn(&str) -> bool,
    ancestor: impl Fn(&str, &str) -> bool,
) -> SendPlan {
    let mut known = BTreeSet::new();
    let mut not = Vec::new();
    let mut peer_refs = BTreeMap::new();
    for tip in theirs {
        let commit = tip.commit.as_str();
        if have(commit) && known.insert(commit) {
            not.push(tip.commit.clone());
        }
        let _previous = peer_refs.insert(tip.name.as_str(), commit);
    }

    let refs = mine
        .iter()
        .filter(|tip| {
            RefKind::is_replicated(&tip.name)
                && match peer_refs.get(tip.name.as_str()) {
                    None => true,
                    Some(&peer) if peer == tip.commit => false,
                    Some(&peer) if known.contains(peer) => ancestor(peer, &tip.commit),
                    Some(_) => tip.name == MAIN_REF,
                }
        })
        .map(|tip| tip.name.clone())
        .collect();

    SendPlan { refs, not }
}

/// Selects the first occurrence of each unseen host and item ID in outbox order.
pub fn ingest_new(
    outbox_ids: &[(String, i64)],
    known: &BTreeSet<(String, i64)>,
) -> Vec<(String, i64)> {
    let mut seen = BTreeSet::new();
    outbox_ids
        .iter()
        .filter(|origin| !known.contains(*origin) && seen.insert(*origin))
        .cloned()
        .collect()
}

/// Identifies the ID namespace of an outbox listing.
#[derive(Clone, Copy, Debug)]
pub enum OutboxIds<'a> {
    /// Local note IDs.
    Notes(&'a [i64]),
    /// Local raw source IDs.
    Raw(&'a [i64]),
}

/// Selects outbox IDs marked resolved in the same namespace, in outbox order.
pub fn deletable(outbox_ids: OutboxIds<'_>, resolved: &ResolvedFile) -> Vec<i64> {
    let (outbox, resolved) = match outbox_ids {
        OutboxIds::Notes(ids) => (ids, &resolved.notes),
        OutboxIds::Raw(ids) => (ids, &resolved.raw),
    };
    let resolved: BTreeSet<_> = resolved.iter().copied().collect();
    outbox
        .iter()
        .copied()
        .filter(|id| resolved.contains(id))
        .collect()
}

/// Returns the next backoff in seconds, starting at 30 and capped at 1800.
pub fn retry_after(prev: Option<u64>) -> u64 {
    prev.map_or(30, |seconds| seconds.saturating_mul(2).min(1800))
}

/// Returns whether the peer has been unreachable for seven days or longer.
///
/// Both timestamps are Unix milliseconds.
pub fn give_up(unreachable_since: i64, now: i64) -> bool {
    const WEEK_MS: i64 = 7 * 24 * 60 * 60 * 1000;
    now.saturating_sub(unreachable_since) >= WEEK_MS
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::{OutboxIds, deletable, give_up, ingest_new, retry_after};
    use crate::wiki::share::format::ResolvedFile;

    const LOCAL: &str = "h_laptop";
    const PEER: &str = "h_mini";

    #[test]
    fn ingest_skips_known_origin_pairs() {
        let known = BTreeSet::from([(LOCAL.into(), 1)]);
        let new = (LOCAL.into(), 2);
        let outbox = [(LOCAL.into(), 1), new.clone(), new.clone()];
        assert_eq!(ingest_new(&outbox, &known), [new]);
    }

    #[test]
    fn two_hosts_same_body_ingest_as_two_items() {
        let note = "keynote starts at noon";
        let captured = [((LOCAL.into(), 1), note), ((PEER.into(), 1), note)];
        let outbox = captured.map(|(origin, _)| origin);
        assert_eq!(ingest_new(&outbox, &BTreeSet::new()), outbox);
    }

    #[test]
    fn outbox_deleted_only_after_resolved() {
        let resolved = ResolvedFile {
            notes: vec![1, 3],
            raw: vec![2, 4],
        };
        let outbox = [1, 2, 5];
        assert_eq!(deletable(OutboxIds::Notes(&outbox), &resolved), [1]);
        assert_eq!(deletable(OutboxIds::Raw(&outbox), &resolved), [2]);
        assert_eq!(
            deletable(OutboxIds::Notes(&outbox), &ResolvedFile::default()),
            Vec::<i64>::new()
        );
    }

    #[test]
    fn retry_backoff_30s_doubles_to_30min() {
        let mut prev = None;
        for seconds in [30, 60, 120, 240, 480, 960, 1800, 1800] {
            assert_eq!(retry_after(prev), seconds);
            prev = Some(seconds);
        }
        assert_eq!(retry_after(Some(u64::MAX)), 1800);
    }

    #[test]
    fn gives_up_after_7_days() {
        let since = 900;
        let week = 7 * 24 * 60 * 60 * 1000;
        assert!(!give_up(since, since + week - 1));
        assert!(give_up(since, since + week));
        assert!(!give_up(since, since - 1));
    }
}
