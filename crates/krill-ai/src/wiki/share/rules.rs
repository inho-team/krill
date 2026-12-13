//! Ownership and update rules for replicated refs.

use std::cmp::Ordering;

/// A commit at a full Git ref name.
pub use krill_protocol::sync::RefTip as Tip;

pub(super) const MAIN_REF: &str = "refs/heads/main";
const HOST_PREFIX: &str = "refs/krill/hosts/";
const LEGACY_PREFIX: &str = "refs/krill/legacy/";
const ORPHAN_PREFIX: &str = "refs/krill/orphans/";

/// Role and ownership of a full Git ref name.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RefKind<'a> {
    /// The curator's shared branch.
    Main,
    /// A participating host's branch.
    Host {
        /// Identifier of the host that owns the branch.
        id: &'a str,
        /// Whether the receiver owns the branch.
        own: bool,
    },
    /// The immutable pre-migration history of a host.
    Legacy {
        /// Identifier of the host whose history was archived.
        id: &'a str,
    },
    /// Split or superseded history stored by the receiver.
    Orphan,
    /// A ref outside the shared wiki namespaces.
    Other,
}

impl<'a> RefKind<'a> {
    /// Classifies a ref name relative to the receiving host.
    pub fn classify(name: &'a str, self_id: &str) -> Self {
        if name == MAIN_REF {
            Self::Main
        } else if let Some(id) = name.strip_prefix(HOST_PREFIX).filter(|id| is_host_id(id)) {
            Self::Host {
                id,
                own: id == self_id,
            }
        } else if let Some(id) = name.strip_prefix(LEGACY_PREFIX).filter(|id| is_host_id(id)) {
            Self::Legacy { id }
        } else if name.strip_prefix(ORPHAN_PREFIX).is_some_and(is_orphan_tail) {
            Self::Orphan
        } else {
            Self::Other
        }
    }

    pub(super) fn is_replicated(name: &'a str) -> bool {
        matches!(
            Self::classify(name, ""),
            Self::Main | Self::Host { .. } | Self::Legacy { .. }
        )
    }
}

pub(super) fn is_host_id(id: &str) -> bool {
    id.strip_prefix("h_").is_some_and(|suffix| {
        !suffix.is_empty()
            && suffix
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
    })
}

fn is_orphan_tail(tail: &str) -> bool {
    tail.split_once('/')
        .is_some_and(|(id, epoch)| is_host_id(id) && epoch.parse::<u64>().is_ok())
}

/// Curator epochs read from the local and incoming main commits.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct EpochPair<'a> {
    /// Identifier of the host resolving the incoming update.
    pub self_id: &'a str,
    /// Local epoch. Ignored when creating the main ref.
    pub old: u64,
    /// Incoming epoch.
    pub new: u64,
}

/// How the receiver may handle an incoming ref.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Acceptance {
    /// Advance the existing ref.
    FastForward,
    /// Create a ref that does not exist locally.
    Create,
    /// Save the local commit before moving main to the incoming higher epoch.
    EpochTakeover {
        /// Ref at which to preserve the local commit before moving main.
        orphan_ref: String,
    },
    /// Save the incoming commit while keeping the local main unchanged.
    SplitDetected {
        /// Ref at which to preserve the incoming commit.
        orphan_ref: String,
    },
    /// Leave the ref unchanged and report a stable rejection reason.
    Reject(&'static str),
}

/// Decides how to handle a verified incoming commit without modifying Git.
///
/// The caller determines whether the local commit is an ancestor of the incoming
/// commit and preserves the indicated orphan before moving any ref.
pub fn accept(
    kind: RefKind<'_>,
    old: Option<&Tip>,
    new: &Tip,
    ff: bool,
    epochs: EpochPair<'_>,
) -> Acceptance {
    let ff = ff || old.is_some_and(|tip| tip.commit == new.commit);
    match kind {
        RefKind::Main if old.is_none() => Acceptance::Create,
        RefKind::Main => accept_main(ff, epochs),
        RefKind::Host { own: true, .. } => Acceptance::Reject("own_ref"),
        RefKind::Host { .. } | RefKind::Legacy { .. } if old.is_none() => Acceptance::Create,
        RefKind::Host { .. } if ff => Acceptance::FastForward,
        RefKind::Host { .. } => Acceptance::Reject("not_fast_forward"),
        RefKind::Legacy { .. } => Acceptance::Reject("legacy_exists"),
        RefKind::Orphan | RefKind::Other => Acceptance::Reject("unknown_ref"),
    }
}

fn accept_main(ff: bool, epochs: EpochPair<'_>) -> Acceptance {
    let orphan_ref = || format!("{ORPHAN_PREFIX}{}/{}", epochs.self_id, epochs.old);
    match epochs.new.cmp(&epochs.old) {
        Ordering::Less => Acceptance::Reject("epoch_regressed"),
        Ordering::Equal | Ordering::Greater if ff => Acceptance::FastForward,
        Ordering::Equal => Acceptance::SplitDetected {
            orphan_ref: orphan_ref(),
        },
        Ordering::Greater => Acceptance::EpochTakeover {
            orphan_ref: orphan_ref(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::{Acceptance, EpochPair, RefKind, Tip, accept};

    const LOCAL: &str = "h_laptop";

    fn tip(name: &str, commit: &str) -> Tip {
        Tip {
            name: name.into(),
            commit: commit.into(),
        }
    }

    fn epochs(old: u64, new: u64) -> EpochPair<'static> {
        EpochPair {
            self_id: LOCAL,
            old,
            new,
        }
    }

    #[test]
    fn unknown_refs_dropped() {
        for name in [
            "refs/heads/other",
            "refs/krill/hosts/h_mini/extra",
            "refs/krill/hosts/",
        ] {
            assert_eq!(RefKind::classify(name, LOCAL), RefKind::Other);
        }
        for name in [
            "refs/heads/other",
            "refs/krill/hosts/h_mini/extra",
            "refs/krill/orphans/h_mini/3",
            "refs/krill/incoming/refs/heads/main",
        ] {
            assert_eq!(
                accept(
                    RefKind::classify(name, LOCAL),
                    None,
                    &tip(name, "new"),
                    true,
                    epochs(3, 4)
                ),
                Acceptance::Reject("unknown_ref")
            );
        }
        assert_eq!(
            RefKind::classify("refs/krill/orphans/h_mini/3", LOCAL),
            RefKind::Orphan
        );
    }
}
