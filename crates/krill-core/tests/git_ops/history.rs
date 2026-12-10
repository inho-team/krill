use krill_core::git::{branches, log, show_commit, status};
use krill_protocol::git::GitOperation;

use super::{Repo, cherry_pick_conflict};

#[test]
fn status_reports_cherry_pick_conflict() {
    let repo = Repo::new();
    let _side = cherry_pick_conflict(&repo);
    let status = status(&repo.path()).unwrap();
    assert_eq!(status.operation, Some(GitOperation::CherryPick));
    assert_eq!(status.conflicts, vec!["a.txt"]);
}

#[test]
fn status_without_operation_has_no_conflicts() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a\n", "one");
    let status = status(&repo.path()).unwrap();
    assert_eq!((status.operation, status.conflicts.len()), (None, 0));
}

#[test]
fn log_returns_newest_first_with_paging() {
    let repo = Repo::new();
    for subject in ["one", "two", "three"] {
        repo.commit_file("a.txt", subject, subject);
    }
    let page = log(&repo.path(), None, 2, 0).unwrap();
    let subjects: Vec<_> = page.iter().map(|commit| commit.subject.as_str()).collect();
    assert_eq!(subjects, ["three", "two"]);
    assert_eq!(page[0].parents.len(), 1);
    assert_eq!(page[0].author, "Fixture");
    assert!(page[0].hash.starts_with(&page[0].short));
    assert_eq!(log(&repo.path(), None, 2, 2).unwrap()[0].subject, "one");
}

#[test]
fn log_of_other_revision() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "base");
    repo.git(&["switch", "-q", "-c", "side"]);
    repo.commit_file("b.txt", "b", "side only");
    repo.git(&["switch", "-q", "main"]);
    assert_eq!(
        log(&repo.path(), Some("side"), 1, 0).unwrap()[0].subject,
        "side only"
    );
}

#[test]
fn log_of_unborn_branch_is_empty() {
    let repo = Repo::new();
    assert!(log(&repo.path(), None, 50, 0).unwrap().is_empty());
}

#[test]
fn log_limit_is_capped_at_200() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "only");
    assert_eq!(log(&repo.path(), None, 5000, 0).unwrap().len(), 1);
}

#[test]
fn show_returns_message_body_and_patch() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a\n", "base");
    repo.put("b.txt", "hi\n");
    repo.git(&["add", "b.txt"]);
    repo.git(&["commit", "-q", "-m", "subject", "-m", "body line"]);
    let hash = repo.head();
    let shown = show_commit(&repo.path(), &hash).unwrap();
    assert_eq!(
        (shown.commit.subject.as_str(), shown.body.trim()),
        ("subject", "body line")
    );
    assert!(shown.patch.contains("+hi"), "{}", shown.patch);
    assert!(!shown.truncated);
}

#[test]
fn show_rejects_option_like_commit() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "base");
    assert!(show_commit(&repo.path(), "--output=/tmp/krill-show").is_err());
}

#[test]
fn branches_report_upstream_and_other_worktree() {
    let repo = Repo::with_origin();
    repo.commit_file("a.txt", "a", "base");
    repo.git(&["push", "-q", "-u", "origin", "main"]);
    repo.commit_file("a.txt", "b", "local");
    let other = repo.0.join("other");
    repo.git(&[
        "worktree",
        "add",
        "-q",
        "-b",
        "feat",
        other.to_str().unwrap(),
    ]);
    let found = branches(&repo.path()).unwrap();
    assert_eq!(found.current.as_deref(), Some("main"));
    let main = found
        .local
        .iter()
        .find(|branch| branch.name == "main")
        .unwrap();
    assert_eq!(
        (main.upstream.as_deref(), main.ahead, main.behind),
        (Some("origin/main"), 1, 0)
    );
    assert!(main.worktree.is_none());
    let feat = found
        .local
        .iter()
        .find(|branch| branch.name == "feat")
        .unwrap();
    assert!(feat.worktree.is_some());
    assert!(found.remote.contains(&"origin/main".to_owned()));
}
