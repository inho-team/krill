use std::time::Duration;

use krill_core::git::{checkout, commit, current_branch, stage, status, unstage};
use krill_protocol::errors::{NOTHING_TO_COMMIT, OPERATION_IN_PROGRESS};

use super::{Repo, cherry_pick_conflict};

const LIMIT: Duration = Duration::from_secs(30);

#[test]
fn stage_handles_spaces_and_hangul() {
    let repo = Repo::new();
    repo.commit_file("base.txt", "base", "base");
    repo.put("새 파일 1.txt", "x");
    stage(&repo.path(), &["새 파일 1.txt".into()]).unwrap();
    let entry = &status(&repo.path()).unwrap().entries[0];
    assert_eq!((entry.path.as_str(), entry.index), ("새 파일 1.txt", 'A'));
}

#[test]
fn stage_includes_deleted_file() {
    let repo = Repo::new();
    repo.commit_file("gone.txt", "x", "base");
    std::fs::remove_file(repo.path().join("gone.txt")).unwrap();
    stage(&repo.path(), &["gone.txt".into()]).unwrap();
    assert_eq!(status(&repo.path()).unwrap().entries[0].index, 'D');
}

#[test]
fn stage_rejects_path_outside_worktree() {
    let repo = Repo::new();
    assert!(stage(&repo.path(), &["../x".into()]).is_err());
    assert!(stage(&repo.path(), &[]).is_err());
}

#[test]
fn unstage_keeps_working_copy() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "base");
    repo.put("a.txt", "changed");
    repo.git(&["add", "a.txt"]);
    unstage(&repo.path(), &["a.txt".into()]).unwrap();
    let entry = &status(&repo.path()).unwrap().entries[0];
    assert_eq!((entry.index, entry.worktree), ('.', 'M'));
}

#[test]
fn unstage_in_unborn_repo() {
    let repo = Repo::new();
    repo.put("a.txt", "a");
    repo.git(&["add", "a.txt"]);
    unstage(&repo.path(), &["a.txt".into()]).unwrap();
    assert_eq!(status(&repo.path()).unwrap().entries[0].index, '?');
}

#[test]
fn commit_creates_commit_and_rejects_empty_stage() {
    let repo = Repo::new();
    repo.put("a.txt", "a");
    repo.git(&["add", "a.txt"]);
    let made = commit(&repo.path(), "첫 커밋", LIMIT).unwrap();
    assert_eq!(made.subject, "첫 커밋");
    assert_eq!(made.hash, repo.head());
    let error = commit(&repo.path(), "again", LIMIT).unwrap_err();
    assert_eq!(error.code(), NOTHING_TO_COMMIT);
}

#[test]
fn commit_with_empty_stage_in_unborn_repo() {
    let repo = Repo::new();
    assert_eq!(
        commit(&repo.path(), "x", LIMIT).unwrap_err().code(),
        NOTHING_TO_COMMIT
    );
}

#[test]
fn commit_rejects_blank_message() {
    let repo = Repo::new();
    repo.put("a.txt", "a");
    repo.git(&["add", "a.txt"]);
    assert!(commit(&repo.path(), "  \n", LIMIT).is_err());
}

#[test]
fn commit_during_cherry_pick_is_refused() {
    let repo = Repo::new();
    let _side = cherry_pick_conflict(&repo);
    let error = commit(&repo.path(), "x", LIMIT).unwrap_err();
    assert_eq!(error.code(), OPERATION_IN_PROGRESS);
}

#[cfg(unix)]
#[test]
fn commit_hook_failure_is_reported() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new();
    let hook = repo.path().join(".git/hooks/pre-commit");
    std::fs::write(&hook, "#!/bin/sh\necho 'lint failed' >&2\nexit 1\n").unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    repo.put("a.txt", "a");
    repo.git(&["add", "a.txt"]);
    let error = commit(&repo.path(), "x", LIMIT).unwrap_err();
    assert!(error.to_string().contains("lint failed"), "{error}");
}

#[test]
fn checkout_switches_and_creates() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "base");
    let created = checkout(&repo.path(), "feat", true, None).unwrap();
    assert_eq!(
        (created.branch.as_str(), created.head),
        ("feat", repo.head())
    );
    assert_eq!(
        current_branch(&repo.path()).unwrap().as_deref(),
        Some("feat")
    );
    assert_eq!(
        checkout(&repo.path(), "main", false, None).unwrap().branch,
        "main"
    );
}

#[test]
fn checkout_creates_from_start_point() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "one");
    let first = repo.head();
    repo.commit_file("a.txt", "b", "two");
    let created = checkout(&repo.path(), "old", true, Some(&first)).unwrap();
    assert_eq!(created.head, first);
}

#[test]
fn checkout_tracks_remote_branch() {
    let repo = Repo::with_origin();
    repo.commit_file("a.txt", "a", "base");
    repo.git(&["push", "-q", "origin", "main", "main:remote-only"]);
    repo.git(&["fetch", "-q", "origin"]);
    let _switched = checkout(&repo.path(), "remote-only", false, None).unwrap();
    let upstream = repo.out(&["rev-parse", "--abbrev-ref", "@{upstream}"]);
    assert_eq!(upstream.trim(), "origin/remote-only");
}

#[test]
fn checkout_rejects_option_like_branch() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "base");
    assert!(checkout(&repo.path(), "-f", false, None).is_err());
    assert!(checkout(&repo.path(), "--orphan", true, None).is_err());
    assert!(checkout(&repo.path(), "x", true, Some("--detach")).is_err());
}

#[test]
fn checkout_during_cherry_pick_is_refused() {
    let repo = Repo::new();
    let _side = cherry_pick_conflict(&repo);
    let error = checkout(&repo.path(), "side", false, None).unwrap_err();
    assert_eq!(error.code(), OPERATION_IN_PROGRESS);
}

#[test]
fn checkout_keeps_unreachable_detached_commit_in_a_ref() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "base");
    repo.git(&["switch", "--detach"]);
    repo.commit_file("a.txt", "detached", "detached");
    let head = repo.head();
    let _switched = checkout(&repo.path(), "main", false, None).unwrap();
    assert!(
        !repo.out(&["for-each-ref", "--contains", &head]).is_empty(),
        "the previous HEAD has no persistent ref"
    );
}

#[cfg(unix)]
#[test]
fn checkout_reconciles_failed_post_checkout_hook_at_same_commit() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "base");
    repo.git(&["branch", "side"]);
    install_hook(&repo, "post-checkout", "echo hook-failed >&2\nexit 2");
    let result = checkout(&repo.path(), "side", false, None);
    assert_eq!(
        current_branch(&repo.path()).unwrap().as_deref(),
        Some("side")
    );
    assert_eq!(result.unwrap().branch, "side");
}

#[cfg(unix)]
#[test]
fn commit_reconciles_timeout_after_post_commit_started() {
    let repo = Repo::new();
    repo.commit_file("a.txt", "a", "base");
    repo.put("a.txt", "b");
    repo.git(&["add", "a.txt"]);
    install_hook(&repo, "post-commit", "exec sleep 10");
    let previous = repo.head();
    let result = commit(&repo.path(), "actual", Duration::from_secs(1));
    assert_ne!(repo.head(), previous, "the commit must precede the timeout");
    assert_eq!(result.unwrap().hash, repo.head());
}

#[cfg(unix)]
fn install_hook(repo: &Repo, name: &str, script: &str) {
    use std::os::unix::fs::PermissionsExt;

    let hook = repo.path().join(".git/hooks").join(name);
    std::fs::write(&hook, format!("#!/bin/sh\n{script}\n")).unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
}
