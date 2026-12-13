//! Integration tests for the shared wiki's local Git operations.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

use krill_ide::git::commit::{commit_all, init_if_missing};
use krill_ide::git::sync::{self, ApplyOutcome, MIN_GIT};

const MAIN: &str = "refs/heads/main";
const HOST: &str = "refs/krill/hosts/h_x";
const INCOMING: &str = "refs/krill/incoming/hosts/h_x";

struct Fixture(PathBuf);

impl Fixture {
    #[expect(
        clippy::unwrap_used,
        reason = "the test requires a temporary directory"
    )]
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let next = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("ks-{}-{next}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }

    #[expect(
        clippy::unwrap_used,
        reason = "the test requires a temporary Git repository"
    )]
    fn repo(&self, name: &str) -> PathBuf {
        let repo = self.path(name);
        fs::create_dir(&repo).unwrap();
        assert!(init_if_missing(&repo).unwrap());
        let _output = git(&repo, &["config", "core.autocrlf", "false"]);
        repo
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _removed = fs::remove_dir_all(&self.0);
    }
}

#[expect(
    clippy::unwrap_used,
    reason = "failure to run fixture Git commands fails the test"
)]
fn git(repo: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .current_dir(repo)
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

#[expect(
    clippy::unwrap_used,
    reason = "the fixture requires the edit to produce a commit"
)]
fn edit_commit(repo: &Path, file: &str, text: &str) -> String {
    fs::write(repo.join(file), text).unwrap();
    commit_all(repo, "Fixture").unwrap().unwrap()
}

#[test]
fn bundle_round_trip_moves_only_missing_commits() {
    let fixture = Fixture::new();
    let a = fixture.repo("a");
    let b = fixture.repo("b");
    let base = edit_commit(&a, "page.md", "base\n");
    let seed = fixture.path("seed.bundle");
    assert!(sync::bundle_create(&a, &seed, &[MAIN], &[]).unwrap());
    sync::bundle_fetch(&b, &seed, &[(MAIN.into(), INCOMING.into())]).unwrap();

    let middle = edit_commit(&a, "page.md", "middle\n");
    let tip = edit_commit(&a, "page.md", "tip\n");
    sync::update_ref(&a, HOST, &tip, None).unwrap();
    let delta = fixture.path("delta.bundle");
    assert!(sync::bundle_create(&a, &delta, &[HOST], &[&base]).unwrap());
    assert!(sync::bundle_verify(&fixture.repo("empty"), &delta).is_err());
    sync::bundle_verify(&b, &delta).unwrap();
    assert!(!sync::has_commit(&b, &middle).unwrap());
    sync::bundle_fetch(&b, &delta, &[(HOST.into(), INCOMING.into())]).unwrap();
    assert_eq!(sync::rev_parse(&b, INCOMING).unwrap(), Some(tip.clone()));
    assert_eq!(sync::rev_parse(&b, MAIN).unwrap(), None);
    assert!(sync::has_commit(&b, &middle).unwrap());

    let no_delta = fixture.path("no delta.bundle");
    assert!(!sync::bundle_create(&a, &no_delta, &[HOST], &[&tip]).unwrap());
    assert!(!no_delta.exists());
    assert!(!b.join(".git/FETCH_HEAD").exists());
}

#[test]
fn bundle_fetch_does_not_partially_update_refs() {
    let fixture = Fixture::new();
    let a = fixture.repo("a");
    let b = fixture.repo("b");
    let tip = edit_commit(&a, "page.md", "base\n");
    sync::update_ref(&a, HOST, &tip, None).unwrap();
    let file = fixture.path("all.bundle");
    assert!(sync::bundle_create(&a, &file, &[MAIN, HOST], &[]).unwrap());

    let blocked = "refs/krill/incoming/locked";
    fs::create_dir_all(b.join(".git/refs/krill/incoming")).unwrap();
    fs::write(b.join(".git").join(format!("{blocked}.lock")), "").unwrap();
    assert!(
        sync::bundle_fetch(
            &b,
            &file,
            &[
                (MAIN.into(), INCOMING.into()),
                (HOST.into(), blocked.into())
            ]
        )
        .is_err()
    );
    assert_eq!(sync::rev_parse(&b, INCOMING).unwrap(), None);
}

#[test]
fn update_ref_rejects_stale_old_value() {
    let fixture = Fixture::new();
    let repo = fixture.repo("repo");
    let old = edit_commit(&repo, "page.md", "old\n");
    let new = edit_commit(&repo, "page.md", "new\n");
    sync::update_ref(&repo, HOST, &old, None).unwrap();
    sync::update_ref(&repo, HOST, &new, Some(&old)).unwrap();
    let error = sync::update_ref(&repo, HOST, &old, Some(&old)).unwrap_err();
    assert_eq!(error.code(), "ref_moved");
    let error = sync::update_ref(&repo, HOST, &old, None).unwrap_err();
    assert_eq!(error.code(), "ref_moved");
    let error = sync::update_ref(&repo, INCOMING, &new, Some(&old)).unwrap_err();
    assert_eq!(error.code(), "ref_moved");
    assert!(sync::update_ref(&repo, HOST, &"0".repeat(old.len()), Some(&new)).is_err());
    assert_eq!(sync::rev_parse(&repo, HOST).unwrap(), Some(new));
}

#[test]
fn revisions_distinguish_missing_commits_and_ancestry() {
    let fixture = Fixture::new();
    let repo = fixture.repo("repo");
    let old = edit_commit(&repo, "page.md", "old\n");
    let new = edit_commit(&repo, "page.md", "new\n");
    let blob = git(&repo, &["rev-parse", "HEAD:page.md"]);
    assert!(!sync::has_commit(&repo, blob.trim()).unwrap());
    let missing = "f".repeat(old.len());
    assert!(!sync::has_commit(&repo, &missing).unwrap());
    assert_eq!(sync::rev_parse(&repo, &missing).unwrap(), None);
    assert!(sync::is_ancestor(&repo, &old, &new).unwrap());
    assert!(!sync::is_ancestor(&repo, &new, &old).unwrap());
    assert!(sync::is_ancestor(&repo, "missing", &old).is_err());
}

#[test]
fn detached_worktree_follows_non_branch_ref() {
    let fixture = Fixture::new();
    let repo = fixture.repo("repo");
    let old = edit_commit(&repo, "page.md", "old\n");
    sync::update_ref(&repo, HOST, &old, None).unwrap();
    let worktree = fixture.path("linked worktree");
    sync::worktree_add_detached(&repo, &worktree, HOST).unwrap();
    assert_eq!(krill_ide::git::current_branch(&worktree).unwrap(), None);
    assert_eq!(
        fs::read_to_string(worktree.join("page.md")).unwrap(),
        "old\n"
    );

    let tip = edit_commit(&repo, "page.md", "new\n");
    sync::update_ref(&repo, HOST, &tip, Some(&old)).unwrap();
    sync::checkout_detached(&worktree, HOST).unwrap();
    assert_eq!(krill_ide::git::current_branch(&worktree).unwrap(), None);
    assert_eq!(sync::rev_parse(&worktree, "HEAD").unwrap(), Some(tip));
    assert_eq!(
        fs::read_to_string(worktree.join("page.md")).unwrap(),
        "new\n"
    );
}

#[test]
fn checkout_paths_refreshes_removals_and_keeps_deferred_edits() {
    let fixture = Fixture::new();
    let repo = fixture.repo("repo");
    for file in ["edited.md", "deleted.md", "literal1.md"] {
        fs::write(repo.join(file), "base\n").unwrap();
    }
    let base = commit_all(&repo, "Base").unwrap().unwrap();
    let worktree = fixture.path("linked");
    sync::worktree_add_detached(&repo, &worktree, &base).unwrap();
    fs::write(worktree.join("edited.md"), "local edit\n").unwrap();
    fs::remove_file(repo.join("deleted.md")).unwrap();
    fs::write(repo.join("edited.md"), "remote edit\n").unwrap();
    let tip = edit_commit(&repo, "literal1.md", "incoming\n");
    sync::checkout_paths(&worktree, &tip, &["deleted.md", "literal1.md"]).unwrap();
    assert!(!worktree.join("deleted.md").exists());
    assert_eq!(
        fs::read_to_string(worktree.join("literal1.md")).unwrap(),
        "incoming\n"
    );
    assert_eq!(
        fs::read_to_string(worktree.join("edited.md")).unwrap(),
        "local edit\n"
    );
    assert_eq!(sync::rev_parse(&worktree, "HEAD").unwrap(), Some(base));
}

#[test]
fn apply_3way_reports_conflict_without_touching_file() {
    let fixture = Fixture::new();
    let owner = fixture.repo("owner");
    fs::write(owner.join("unrelated.md"), "base\n").unwrap();
    let base = edit_commit(&owner, "page with space.md", "base\n");
    let replica = fixture.path("replica");
    sync::worktree_add_detached(&owner, &replica, &base).unwrap();
    fs::write(replica.join("page with space.md"), "replica\n").unwrap();
    fs::write(replica.join("unrelated.md"), "replica\n").unwrap();
    let patch = fixture.path("edit.patch");
    fs::write(&patch, sync::diff_patch(&replica, &base).unwrap()).unwrap();

    let tip = edit_commit(&owner, "page with space.md", "owner\n");
    assert_eq!(
        sync::apply_3way(&owner, &patch).unwrap(),
        ApplyOutcome::Conflict(vec!["page with space.md".into()])
    );
    assert_eq!(
        fs::read_to_string(owner.join("page with space.md")).unwrap(),
        "owner\n"
    );
    assert_eq!(
        fs::read_to_string(owner.join("unrelated.md")).unwrap(),
        "base\n"
    );
    assert_eq!(git(&owner, &["status", "--porcelain"]), "");
    assert_eq!(sync::rev_parse(&owner, "HEAD").unwrap(), Some(tip));
}

#[test]
fn apply_3way_reports_edits_to_a_removed_path() {
    let fixture = Fixture::new();
    let owner = fixture.repo("owner");
    let base = edit_commit(&owner, "removed path.md", "base\n");
    let replica = fixture.path("replica");
    sync::worktree_add_detached(&owner, &replica, &base).unwrap();
    fs::write(replica.join("removed path.md"), "replica\n").unwrap();
    let patch = fixture.path("edit.patch");
    fs::write(&patch, sync::diff_patch(&replica, &base).unwrap()).unwrap();
    fs::remove_file(owner.join("removed path.md")).unwrap();
    let _tip = commit_all(&owner, "Remove page").unwrap().unwrap();
    assert_eq!(
        sync::apply_3way(&owner, &patch).unwrap(),
        ApplyOutcome::Conflict(vec!["removed path.md".into()])
    );
    assert!(!owner.join("removed path.md").exists());
    assert_eq!(git(&owner, &["status", "--porcelain"]), "");
}

#[test]
fn apply_3way_reports_deletions_of_an_edited_path() {
    let fixture = Fixture::new();
    let owner = fixture.repo("owner");
    let base = edit_commit(&owner, "edited path.md", "base\n");
    let replica = fixture.path("replica");
    sync::worktree_add_detached(&owner, &replica, &base).unwrap();
    fs::remove_file(replica.join("edited path.md")).unwrap();
    let patch = fixture.path("edit.patch");
    fs::write(&patch, sync::diff_patch(&replica, &base).unwrap()).unwrap();
    let _tip = edit_commit(&owner, "edited path.md", "owner\n");
    assert_eq!(
        sync::apply_3way(&owner, &patch).unwrap(),
        ApplyOutcome::Conflict(vec!["edited path.md".into()])
    );
    assert_eq!(
        fs::read_to_string(owner.join("edited path.md")).unwrap(),
        "owner\n"
    );
    assert_eq!(git(&owner, &["status", "--porcelain"]), "");
}

#[test]
fn apply_3way_keeps_non_overlapping_owner_edits() {
    let fixture = Fixture::new();
    let owner = fixture.repo("owner");
    let base = edit_commit(&owner, "page.md", "first\nsecond\nthird\nfourth\n");
    let replica = fixture.path("replica");
    sync::worktree_add_detached(&owner, &replica, &base).unwrap();
    fs::write(replica.join("page.md"), "first\nsecond\nthird\nreplica\n").unwrap();
    let patch = fixture.path("edit.patch");
    fs::write(&patch, sync::diff_patch(&replica, &base).unwrap()).unwrap();
    let _tip = edit_commit(&owner, "page.md", "owner\nsecond\nthird\nfourth\n");
    assert_eq!(
        sync::apply_3way(&owner, &patch).unwrap(),
        ApplyOutcome::Clean
    );
    assert_eq!(
        fs::read_to_string(owner.join("page.md")).unwrap(),
        "owner\nsecond\nthird\nreplica\n"
    );
}

#[test]
fn apply_3way_refuses_to_overwrite_an_unstaged_edit() {
    let fixture = Fixture::new();
    let owner = fixture.repo("owner");
    let base = edit_commit(&owner, "page.md", "base\n");
    let replica = fixture.path("replica");
    sync::worktree_add_detached(&owner, &replica, &base).unwrap();
    fs::write(replica.join("page.md"), "replica\n").unwrap();
    let patch = fixture.path("edit.patch");
    fs::write(&patch, sync::diff_patch(&replica, &base).unwrap()).unwrap();

    fs::write(owner.join("page.md"), "unstaged\n").unwrap();
    assert!(sync::apply_3way(&owner, &patch).is_err());
    assert_eq!(
        fs::read_to_string(owner.join("page.md")).unwrap(),
        "unstaged\n"
    );
    assert_eq!(git(&owner, &["diff", "--cached"]), "");
}

#[test]
fn diff_patch_applies_new_and_binary_files_and_commit_appends_trailer() {
    let fixture = Fixture::new();
    let owner = fixture.repo("owner");
    fs::write(owner.join("image.bin"), b"\0base\0").unwrap();
    let base = edit_commit(&owner, "page.md", "keep\n");
    let replica = fixture.path("replica");
    sync::worktree_add_detached(&owner, &replica, &base).unwrap();
    fs::write(replica.join("new.md"), "new\n").unwrap();
    fs::write(replica.join("image.bin"), b"\0edited\0").unwrap();
    let patch = fixture.path("edit.patch");
    fs::write(&patch, sync::diff_patch(&replica, &base).unwrap()).unwrap();
    assert_eq!(git(&replica, &["diff", "--cached"]), "");
    assert_eq!(
        sync::apply_3way(&owner, &patch).unwrap(),
        ApplyOutcome::Clean
    );
    assert_eq!(fs::read(owner.join("image.bin")).unwrap(), b"\0edited\0");
    assert_eq!(fs::read_to_string(owner.join("new.md")).unwrap(), "new\n");
    let commit =
        sync::commit_with_trailer(&owner, "Direct edit", Some(("Krill-Edit", "h_x/42"))).unwrap();
    assert!(commit.is_some());
    let message = git(&owner, &["log", "-1", "--format=%B"]);
    assert_eq!(message.trim_end(), "Direct edit\n\nKrill-Edit: h_x/42");
    assert_eq!(
        sync::commit_with_trailer(&owner, "Clean", None).unwrap(),
        None
    );
}

#[test]
fn changed_paths_lists_all_at_creation_and_both_paths_of_a_rename() {
    let fixture = Fixture::new();
    let repo = fixture.repo("repo");
    fs::write(repo.join("keep.md"), "keep\n").unwrap();
    let base = edit_commit(&repo, "before.md", "move me\n");
    fs::rename(repo.join("before.md"), repo.join("after name.md")).unwrap();
    let tip = commit_all(&repo, "Rename").unwrap().unwrap();
    assert_eq!(
        sync::changed_paths(&repo, None, &tip).unwrap(),
        ["after name.md", "keep.md"]
    );
    assert_eq!(
        sync::changed_paths(&repo, Some(&base), &tip).unwrap(),
        ["after name.md", "before.md"]
    );
}

#[test]
fn init_creates_main_branch() {
    const REPO_VAR: &str = "KRILL_TEST_GIT_INIT_REPO";
    if let Some(repo) = std::env::var_os(REPO_VAR) {
        let repo = PathBuf::from(repo);
        assert_eq!(
            git(&repo, &["config", "--get", "init.defaultBranch"]).trim(),
            "master"
        );
        assert!(init_if_missing(&repo).unwrap());
        assert_eq!(git(&repo, &["symbolic-ref", "HEAD"]).trim(), MAIN);
        return;
    }

    let fixture = Fixture::new();
    let repo = fixture.path("repo");
    fs::create_dir(&repo).unwrap();
    let config = fixture.path(".gitconfig");
    fs::write(&config, "[init]\n\tdefaultBranch = master\n").unwrap();
    let output = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "init_creates_main_branch", "--nocapture"])
        .env(REPO_VAR, &repo)
        .env("GIT_CONFIG_GLOBAL", config)
        .env("HOME", &fixture.0)
        .env("XDG_CONFIG_HOME", &fixture.0)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stdout)
    );
}

#[test]
fn rename_branch_master_to_main() {
    let fixture = Fixture::new();
    let repo = fixture.repo("repo");
    let tip = edit_commit(&repo, "page.md", "base\n");
    let _output = git(&repo, &["branch", "-m", "main", "master"]);
    let _output = git(&repo, &["branch", "main"]);
    assert!(sync::rename_branch(&repo, "master", "main").is_err());
    assert_eq!(
        git(&repo, &["symbolic-ref", "HEAD"]).trim(),
        "refs/heads/master"
    );
    let _output = git(&repo, &["branch", "-d", "main"]);
    sync::rename_branch(&repo, "master", "main").unwrap();
    assert_eq!(git(&repo, &["symbolic-ref", "HEAD"]).trim(), MAIN);
    assert_eq!(sync::rev_parse(&repo, MAIN).unwrap(), Some(tip));
}

#[test]
fn require_version_accepts_the_supported_git_and_rejects_older_versions() {
    assert!(sync::version().unwrap() >= MIN_GIT);
    sync::require_version(MIN_GIT).unwrap();
    let error = sync::require_version((u32::MAX, 0, 0)).unwrap_err();
    assert_eq!(error.code(), "git_too_old");
}

#[cfg(unix)]
#[test]
fn require_version_parses_apple_git() {
    use std::os::unix::fs::PermissionsExt;

    const FAKE_GIT_VAR: &str = "KRILL_TEST_FAKE_APPLE_GIT";
    if std::env::var_os(FAKE_GIT_VAR).is_some() {
        assert_eq!(sync::version().unwrap(), (2, 54, 0));
        sync::require_version((2, 54, 0)).unwrap();
        return;
    }

    let fixture = Fixture::new();
    let git = fixture.path("git");
    fs::write(
        &git,
        "#!/bin/sh\nprintf '%s\\n' 'git version 2.54.0 (Apple Git-157)'\n",
    )
    .unwrap();
    fs::set_permissions(&git, fs::Permissions::from_mode(0o700)).unwrap();
    let output = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "require_version_parses_apple_git", "--nocapture"])
        .env(FAKE_GIT_VAR, "1")
        .env("PATH", &fixture.0)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stdout)
    );
}
