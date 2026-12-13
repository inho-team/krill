//! Public shared wiki rules used by the daemon.

use krill_ai::wiki::share::{
    plan::to_send,
    rules::{Acceptance, EpochPair, RefKind, accept},
};
use krill_protocol::sync::RefTip;

const MAIN: &str = "refs/heads/main";
const LOCAL: &str = "h_laptop";
const PEER: &str = "h_mini";
const HOST: &str = "refs/krill/hosts/h_mini";
const LEGACY: &str = "refs/krill/legacy/h_mini";

fn tip(name: &str, commit: &str) -> RefTip {
    RefTip {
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

fn main_update(ff: bool, old_epoch: u64, new_epoch: u64) -> Acceptance {
    accept(
        RefKind::Main,
        Some(&tip(MAIN, "local")),
        &tip(MAIN, "incoming"),
        ff,
        epochs(old_epoch, new_epoch),
    )
}

#[test]
fn main_requires_fast_forward_and_non_decreasing_epoch() {
    assert_eq!(main_update(true, 3, 3), Acceptance::FastForward);
    assert_eq!(main_update(true, 3, 4), Acceptance::FastForward);
    assert_eq!(
        main_update(true, 3, 2),
        Acceptance::Reject("epoch_regressed")
    );
}

#[test]
fn higher_epoch_divergence_becomes_takeover_with_orphan_ref() {
    assert_eq!(
        main_update(false, 3, 4),
        Acceptance::EpochTakeover {
            orphan_ref: "refs/krill/orphans/h_laptop/3".into(),
        }
    );
}

#[test]
fn same_epoch_divergence_is_split_detected() {
    assert_eq!(
        main_update(false, 3, 3),
        Acceptance::SplitDetected {
            orphan_ref: "refs/krill/orphans/h_laptop/3".into(),
        }
    );
}

#[test]
fn lower_epoch_side_rejects_incoming_older_main() {
    assert_eq!(
        main_update(false, 4, 3),
        Acceptance::Reject("epoch_regressed")
    );
}

#[test]
fn own_host_ref_is_never_accepted() {
    let own = tip("refs/krill/hosts/h_laptop", "incoming");
    assert_eq!(
        RefKind::classify(&own.name, LOCAL),
        RefKind::Host {
            id: LOCAL,
            own: true,
        }
    );
    for old in [None, Some(&own)] {
        assert_eq!(
            accept(
                RefKind::classify(&own.name, LOCAL),
                old,
                &own,
                true,
                epochs(3, 4)
            ),
            Acceptance::Reject("own_ref")
        );
    }
}

#[test]
fn hosted_ref_updates_need_fast_forward() {
    let old = tip(HOST, "local");
    let new = tip(HOST, "incoming");
    let kind = || RefKind::classify(HOST, LOCAL);
    assert_eq!(
        accept(kind(), None, &new, false, epochs(3, 3)),
        Acceptance::Create
    );
    assert_eq!(
        accept(kind(), Some(&old), &new, true, epochs(3, 3)),
        Acceptance::FastForward
    );
    assert_eq!(
        accept(kind(), Some(&old), &new, false, epochs(3, 4)),
        Acceptance::Reject("not_fast_forward")
    );
}

#[test]
fn legacy_ref_created_once() {
    let old = tip(LEGACY, "local");
    let new = tip(LEGACY, "incoming");
    let kind = || RefKind::classify(LEGACY, LOCAL);
    assert_eq!(kind(), RefKind::Legacy { id: PEER });
    assert_eq!(
        accept(kind(), None, &new, false, epochs(3, 3)),
        Acceptance::Create
    );
    assert_eq!(
        accept(kind(), Some(&old), &new, true, epochs(3, 4)),
        Acceptance::Reject("legacy_exists")
    );
}

#[test]
fn send_plan_skips_refs_peer_already_has() {
    let mine = [
        tip(MAIN, "main"),
        tip(HOST, "host-new"),
        tip(LEGACY, "legacy"),
    ];
    let theirs = [tip(MAIN, "main"), tip(HOST, "host-old")];
    let plan = to_send(
        &mine,
        &theirs,
        |_| true,
        |from, to| (from, to) == ("host-old", "host-new"),
    );
    assert_eq!(plan.refs, [HOST, LEGACY]);
    assert_eq!(plan.not, ["main", "host-old"]);
}

#[test]
fn send_plan_waits_when_peer_ahead() {
    let mine = [tip(MAIN, "local-main"), tip(HOST, "local-host")];
    let theirs = [tip(MAIN, "known-main-ahead"), tip(HOST, "unknown-host")];
    let plan = to_send(
        &mine,
        &theirs,
        |oid| oid == "known-main-ahead",
        |_, _| false,
    );
    assert_eq!(plan.refs, Vec::<String>::new());
    assert_eq!(plan.not, ["known-main-ahead"]);
}

#[test]
fn diverged_main_is_sent_both_ways() {
    let a = [
        tip(MAIN, "main-a"),
        tip(HOST, "host-a"),
        tip(LEGACY, "common"),
    ];
    let b = [
        tip(MAIN, "main-b"),
        tip(HOST, "host-b"),
        tip(LEGACY, "common"),
    ];
    for (mine, theirs) in [(&a, &b), (&b, &a)] {
        let plan = to_send(mine, theirs, |oid| oid == "common", |_, _| false);
        assert_eq!(plan.refs, [MAIN]);
        assert_eq!(plan.not, ["common"]);
    }
}

#[test]
fn split_stops_resending_after_orphan_kept() {
    let a = [
        tip(MAIN, "main-a"),
        tip("refs/krill/orphans/h_laptop/3", "main-b"),
    ];
    let b = [
        tip(MAIN, "main-b"),
        tip("refs/krill/orphans/h_mini/3", "main-a"),
    ];
    for (mine, theirs) in [(&a, &b), (&b, &a)] {
        assert_eq!(
            to_send(mine, theirs, |_| true, |_, _| false).refs,
            Vec::<String>::new()
        );
        assert_eq!(
            to_send(mine, &theirs[..1], |_| true, |_, _| false).refs,
            Vec::<String>::new()
        );
    }
}
