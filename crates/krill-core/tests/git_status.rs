//! Files and Changes Git queries against disposable worktrees.

use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};

use krill_core::git::{diff, status};

struct Repo(PathBuf);

impl Repo {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let repo =
            Self(std::env::temp_dir().join(format!("krill-git-status-{}-{n}", std::process::id())));
        repo.git(&["init", "-b", "main"]);
        repo.git(&["config", "status.renames", "true"]);
        repo
    }

    #[expect(clippy::unwrap_used, reason = "The Git fixture must run real commands")]
    fn git(&self, args: &[&str]) {
        fs::create_dir_all(&self.0).unwrap();
        let output = Command::new("git")
            .current_dir(&self.0)
            .args([
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "-c",
                "core.autocrlf=false",
            ])
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[expect(clippy::unwrap_used, reason = "The fixture must write its test file")]
    fn put(&self, file: &str, bytes: impl AsRef<[u8]>) {
        fs::write(self.0.join(file), bytes).unwrap();
    }

    fn initial_commit(&self) {
        self.git(&["add", "."]);
        self.git(&["commit", "-m", "initial"]);
    }
}

impl Drop for Repo {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

#[test]
fn status_lists_modified_staged_untracked_renamed() {
    let repo = Repo::new();
    for (file, contents) in [
        ("modified", "alpha\n"),
        ("staged", "beta\n"),
        ("old", "gamma\n"),
    ] {
        repo.put(file, contents);
    }
    repo.initial_commit();
    repo.put("modified", "modified\n");
    repo.put("staged", "staged\n");
    repo.put("untracked", "untracked\n");
    repo.git(&["add", "staged"]);
    repo.git(&["mv", "old", "new"]);
    let state = status(&repo.0).unwrap();
    let mut entries = state
        .entries
        .iter()
        .map(|entry| {
            (
                entry.path.as_str(),
                entry.orig_path.as_deref(),
                entry.index,
                entry.worktree,
            )
        })
        .collect::<Vec<_>>();
    entries.sort_unstable();
    assert_eq!(
        entries,
        [
            ("modified", None, '.', 'M'),
            ("new", Some("old"), 'R', '.'),
            ("staged", None, 'M', '.'),
            ("untracked", None, '?', '?')
        ]
    );
    assert!(!state.truncated);
}

#[test]
fn status_handles_spaces_and_hangul_names() {
    let repo = Repo::new();
    repo.put("한글 파일.txt", "new\n");
    let state = status(&repo.0).unwrap();
    assert_eq!(state.entries[0].path, "한글 파일.txt");
    assert_eq!(state.branch.as_deref(), Some("main"));
}

#[test]
fn status_reports_branch_ahead() {
    let repo = Repo::new();
    repo.put("tracked", "initial\n");
    repo.initial_commit();
    repo.git(&["remote", "add", "origin", "."]);
    repo.git(&["update-ref", "refs/remotes/origin/main", "HEAD"]);
    repo.git(&["branch", "--set-upstream-to", "origin/main"]);
    repo.git(&["commit", "--allow-empty", "-m", "ahead"]);
    let state = status(&repo.0).unwrap();
    assert_eq!((state.ahead, state.behind), (1, 0));
}

#[test]
fn diff_untracked_file_shows_additions() {
    let repo = Repo::new();
    repo.put("한글 파일.txt", "new line\n");
    let patch = diff(&repo.0, "한글 파일.txt", false).unwrap();
    assert!(patch.text.contains("+new line"));
    assert!(!patch.binary && !patch.truncated);
}

#[test]
fn diff_staged_vs_worktree_differ() {
    let repo = Repo::new();
    repo.put("tracked", "original\n");
    repo.initial_commit();
    repo.put("tracked", "staged\n");
    repo.git(&["add", "tracked"]);
    repo.put("tracked", "working\n");
    assert!(
        diff(&repo.0, "tracked", true)
            .unwrap()
            .text
            .contains("-original\n+staged")
    );
    assert!(
        diff(&repo.0, "tracked", false)
            .unwrap()
            .text
            .contains("-staged\n+working")
    );
}

#[test]
fn diff_large_file_is_truncated() {
    let repo = Repo::new();
    repo.put("large", "x".repeat(2 << 20));
    let patch = diff(&repo.0, "large", false).unwrap();
    assert!(patch.truncated);
    assert!(patch.text.starts_with("diff --git"));
    assert_eq!(patch.text.len(), 1 << 20);
}

#[test]
fn binary_diff_flagged() {
    let repo = Repo::new();
    repo.put("binary", b"\0\x01\x82");
    let patch = diff(&repo.0, "binary", false).unwrap();
    assert!(patch.binary);
    assert!(!patch.truncated);
}

#[cfg(unix)]
#[test]
fn status_and_diff_disable_repository_fsmonitor() {
    use std::os::unix::fs::PermissionsExt;

    let repo = Repo::new();
    repo.put("tracked", "old\n");
    repo.initial_commit();
    let hook = repo.0.join(".git/fixture-monitor");
    repo.put(
        ".git/fixture-monitor",
        "#!/bin/sh\n: > .git/monitor-ran\nexit 1\n",
    );
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
    repo.git(&["config", "core.fsmonitor", hook.to_str().unwrap()]);
    repo.put("tracked", "new\n");
    assert_eq!(status(&repo.0).unwrap().entries.len(), 1);
    assert!(
        diff(&repo.0, "tracked", false)
            .unwrap()
            .text
            .contains("+new")
    );
    assert!(!repo.0.join(".git/monitor-ran").exists());
}

#[cfg(unix)]
#[test]
fn diff_disables_repository_textconv() {
    use std::os::unix::fs::PermissionsExt;

    let repo = Repo::new();
    repo.put(".gitattributes", "tracked diff=fixture\n");
    repo.put("tracked", "old\n");
    repo.initial_commit();
    let hook = repo.0.join(".git/fixture-converter");
    repo.put(
        ".git/fixture-converter",
        "#!/bin/sh\n: > .git/converter-ran\nprintf 'filtered\\n'\n",
    );
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
    repo.git(&["config", "diff.fixture.textconv", hook.to_str().unwrap()]);
    repo.put("tracked", "new\n");
    assert!(
        diff(&repo.0, "tracked", false)
            .unwrap()
            .text
            .contains("+new")
    );
    assert!(!repo.0.join(".git/converter-ran").exists());
}
