use std::time::Duration;

use krill_core::git::{PickKind, branches, log, pick, push, sequence, stage, status};
use krill_protocol::errors::OPERATION_IN_PROGRESS;
use krill_protocol::git::{GitOperation, PickOutcome, SequenceAction};

use super::Repo;

const LIMIT: Duration = Duration::from_mins(1);

/// Main has `a.txt` = "main"; side has a clean commit (b.txt) and a conflicting one (a.txt).
fn diverged() -> (Repo, String, String) {
    let repo = Repo::new();
    repo.commit_file("a.txt", "base\n", "base");
    repo.git(&["switch", "-q", "-c", "side"]);
    repo.commit_file("b.txt", "b\n", "add b");
    let clean = repo.head();
    repo.commit_file("a.txt", "side\n", "side edit");
    let conflicting = repo.head();
    repo.git(&["switch", "-q", "main"]);
    repo.commit_file("a.txt", "main\n", "main edit");
    (repo, clean, conflicting)
}

#[test]
fn cherry_pick_clean_and_conflict_then_abort() {
    let (repo, clean, conflicting) = diverged();
    let done = pick(
        &repo.path(),
        PickKind::CherryPick,
        std::slice::from_ref(&clean),
    )
    .unwrap();
    assert_eq!(done, PickOutcome::Done { head: repo.head() });
    let before = repo.head();
    let stopped = pick(
        &repo.path(),
        PickKind::CherryPick,
        std::slice::from_ref(&conflicting),
    )
    .unwrap();
    assert_eq!(
        stopped,
        PickOutcome::Conflict {
            files: vec!["a.txt".into()],
            current: Some(conflicting),
        }
    );
    let busy = pick(&repo.path(), PickKind::CherryPick, &[clean]).unwrap_err();
    assert_eq!(busy.code(), OPERATION_IN_PROGRESS);
    assert_eq!(
        sequence(&repo.path(), SequenceAction::Abort).unwrap(),
        PickOutcome::Aborted
    );
    assert_eq!(status(&repo.path()).unwrap().operation, None);
    assert_eq!(repo.head(), before);
}

#[test]
fn conflict_resolved_then_continue() {
    let (repo, _clean, conflicting) = diverged();
    let _stopped = pick(&repo.path(), PickKind::CherryPick, &[conflicting]).unwrap();
    repo.put("a.txt", "resolved\n");
    stage(&repo.path(), &["a.txt".into()]).unwrap();
    let done = sequence(&repo.path(), SequenceAction::Continue).unwrap();
    assert_eq!(done, PickOutcome::Done { head: repo.head() });
    assert_eq!(
        log(&repo.path(), None, 1, 0).unwrap()[0].subject,
        "side edit"
    );
}

#[test]
fn skip_drops_conflicting_commit() {
    let (repo, _clean, conflicting) = diverged();
    let before = repo.head();
    let _stopped = pick(&repo.path(), PickKind::CherryPick, &[conflicting]).unwrap();
    let skipped = sequence(&repo.path(), SequenceAction::Skip).unwrap();
    assert_eq!(skipped, PickOutcome::Done { head: before });
}

#[test]
fn revert_creates_revert_commit() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "one\n", "one");
    repo.commit_file("a.txt", "two\n", "two");
    let target = repo.head();
    let done = pick(&repo.path(), PickKind::Revert, &[target]).unwrap();
    assert_eq!(done, PickOutcome::Done { head: repo.head() });
    let subject = log(&repo.path(), None, 1, 0).unwrap()[0].subject.clone();
    assert!(subject.starts_with("Revert \""), "{subject}");
}

#[test]
fn pick_rejects_option_like_commit() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "base");
    assert!(pick(&repo.path(), PickKind::Revert, &["--abort".into()]).is_err());
    assert!(pick(&repo.path(), PickKind::CherryPick, &[]).is_err());
}

#[test]
fn sequence_refuses_merge() {
    let (repo, _clean, _conflicting) = diverged();
    repo.git_fails(&["merge", "side"]);
    assert!(sequence(&repo.path(), SequenceAction::Continue).is_err());
    assert_eq!(
        status(&repo.path()).unwrap().operation,
        Some(GitOperation::Merge)
    );
}

#[test]
fn sequence_without_operation_fails() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "base");
    assert!(sequence(&repo.path(), SequenceAction::Abort).is_err());
}

#[test]
fn push_sets_upstream_when_missing() {
    let repo = Repo::with_origin();
    repo.commit_file("a.txt", "a", "base");
    repo.git(&["switch", "-q", "-c", "feat"]);
    repo.commit_file("b.txt", "b", "feat");
    let out = push(&repo.path(), LIMIT).unwrap();
    assert_eq!(
        (
            out.remote.as_str(),
            out.branch.as_str(),
            out.created,
            out.old,
            out.new
        ),
        ("origin", "feat", true, None, repo.head())
    );
    let found = branches(&repo.path()).unwrap();
    let feat = found
        .local
        .iter()
        .find(|branch| branch.name == "feat")
        .unwrap();
    assert_eq!(feat.upstream.as_deref(), Some("origin/feat"));
}

#[test]
fn push_updates_existing_upstream() {
    let repo = Repo::with_origin();
    repo.commit_file("a.txt", "a", "base");
    repo.git(&["push", "-q", "-u", "origin", "main"]);
    let old = repo.head();
    repo.commit_file("a.txt", "b", "next");
    let out = push(&repo.path(), LIMIT).unwrap();
    assert_eq!(
        (out.created, out.old, out.new),
        (false, Some(old), repo.head())
    );
}

#[test]
fn push_reports_rejection() {
    let repo = Repo::with_origin();
    repo.commit_file("a.txt", "a", "base");
    repo.git(&["push", "-q", "-u", "origin", "main"]);
    // Another clone moves origin/main first.
    let other = repo.0.join("other");
    let origin = repo.0.join("origin.git");
    let _cloned = super::run_git(
        &repo.0,
        &[
            "clone",
            "-q",
            origin.to_str().unwrap(),
            other.to_str().unwrap(),
        ],
    );
    std::fs::write(other.join("c.txt"), "c").unwrap();
    let _added = super::run_git(&other, &["add", "c.txt"]);
    let _committed = super::run_git(&other, &["commit", "-q", "-m", "remote"]);
    let _pushed = super::run_git(&other, &["push", "-q", "origin", "main"]);
    repo.commit_file("a.txt", "local", "local");
    let error = push(&repo.path(), LIMIT).unwrap_err();
    assert!(error.to_string().contains("rejected"), "{error}");
}

#[test]
fn push_refuses_detached_head() {
    let repo = Repo::with_origin();
    repo.commit_file("a.txt", "a", "base");
    repo.git(&["switch", "-q", "--detach"]);
    assert!(push(&repo.path(), LIMIT).is_err());
}

#[test]
fn push_refuses_upstream_with_other_name() {
    let repo = Repo::with_origin();
    repo.commit_file("a.txt", "a", "base");
    repo.git(&["push", "-q", "-u", "origin", "main"]);
    let remote_main = repo.head();
    // `git switch -c feat origin/main` tracks origin/main under another name.
    repo.git(&["switch", "-q", "-c", "feat", "--track", "origin/main"]);
    repo.commit_file("b.txt", "b", "feat");
    assert!(push(&repo.path(), LIMIT).is_err());
    let origin = repo.0.join("origin.git");
    let main = super::run_git(&origin, &["rev-parse", "main"]);
    assert_eq!(main.trim(), remote_main);
}
