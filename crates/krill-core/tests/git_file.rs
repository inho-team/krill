//! File-specific Git operations against disposable worktrees.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::{fs, path::PathBuf, process::Command};

use krill_core::git::{HunkTarget, apply_hunk, blame, diff, log_file, patch_paths, show};

struct Repo(PathBuf);

#[expect(
    clippy::unwrap_used,
    reason = "Fixture setup must report the exact failing operation"
)]
impl Repo {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("krill-git-file-{}-{id}", std::process::id()));
        fs::create_dir(&path).unwrap();
        let repo = Self(path.canonicalize().unwrap());
        let _output = repo.git(&["init"]);
        let _config = repo.git(&["config", "core.autocrlf", "false"]);
        repo
    }

    fn git(&self, args: &[&str]) -> String {
        let output = Command::new("git")
            .current_dir(&self.0)
            .args([
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "-c",
                "commit.gpgsign=false",
            ])
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap().trim().into()
    }

    fn commit(&self, subject: &str) -> String {
        let _add = self.git(&["add", "-A"]);
        let _commit = self.git(&["commit", "-m", subject]);
        self.git(&["rev-parse", "HEAD"])
    }

    fn fixture() -> (Self, PathBuf) {
        let repo = Self::new();
        let file = repo.0.join("space 한글.txt");
        fs::write(&file, "one\ntwo\nthree\n").unwrap();
        let _first = repo.commit("initial");
        (repo, file)
    }
}

impl Drop for Repo {
    fn drop(&mut self) {
        let _result = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn blame_marks_each_line_and_uncommitted() {
    let (repo, file) = Repo::fixture();
    fs::write(&file, "one\ntwo\nchanged\n").unwrap();
    let commit = repo.commit("change");
    fs::write(&file, "one\ntwo\nchanged\nfour\n").unwrap();
    let lines = blame(&file).unwrap();
    assert_eq!(
        lines.iter().map(|line| line.line).collect::<Vec<_>>(),
        [0, 1, 2, 3]
    );
    assert_eq!(lines[2].commit, commit);
    assert_eq!(lines[3].commit, "0".repeat(40));
    assert_eq!(lines[3].author, "Not Committed Yet");
    assert!(
        lines
            .iter()
            .all(|line| line.time.len() == 25 && line.time.contains('T'))
    );
}

#[test]
fn log_file_follows_rename_and_clamps_limit() {
    let (repo, file) = Repo::fixture();
    let renamed = repo.0.join("renamed");
    fs::rename(&file, &renamed).unwrap();
    let _new = repo.commit("rename");
    let logs = log_file(&renamed, 500).unwrap();
    assert_eq!(
        logs.iter()
            .map(|commit| commit.subject.as_str())
            .collect::<Vec<_>>(),
        ["rename", "initial"]
    );
    assert!(
        logs.iter()
            .all(|commit| commit.author == "Fixture" && commit.time.contains('T'))
    );
    assert_eq!(log_file(&renamed, 0).unwrap().len(), 1);
}

#[test]
fn show_reads_head_index_and_old_renamed_path() {
    let (repo, file) = Repo::fixture();
    let initial = repo.git(&["rev-parse", "HEAD"]);
    fs::write(&file, "modified\n").unwrap();
    for reference in ["HEAD", "INDEX"] {
        assert_eq!(show(&file, reference).unwrap(), b"one\ntwo\nthree\n");
    }
    fs::write(&file, "one\ntwo\nthree\n").unwrap();
    let renamed = repo.0.join("renamed");
    fs::rename(&file, &renamed).unwrap();
    let _new = repo.commit("rename");
    assert_eq!(show(&renamed, &initial[..8]).unwrap(), b"one\ntwo\nthree\n");
}

#[test]
fn show_reads_first_parent_and_maps_missing_parent() {
    let (repo, file) = Repo::fixture();
    let initial = repo.git(&["rev-parse", "HEAD"]);
    assert_eq!(
        show(&file, &format!("{initial}^")).unwrap_err().code(),
        "not_found"
    );
    fs::write(&file, "changed\n").unwrap();
    let second = repo.commit("change");
    assert_eq!(
        show(&file, &format!("{second}^")).unwrap(),
        b"one\ntwo\nthree\n"
    );
    assert_eq!(
        show(&file, &format!("{second}^2")).unwrap_err().code(),
        "invalid_params"
    );
}

#[test]
fn show_reports_missing_objects_and_rejects_options() {
    let (repo, file) = Repo::fixture();
    assert_eq!(show(&file, "deadbeef").unwrap_err().code(), "not_found");
    assert_eq!(
        show(&repo.0.join("gone/nested"), "HEAD")
            .unwrap_err()
            .code(),
        "not_found"
    );
    assert_eq!(
        show(&file, "--output=x").unwrap_err().code(),
        "invalid_params"
    );
}

#[test]
fn stage_and_revert_hunk_use_the_requested_target() {
    let (repo, file) = Repo::fixture();
    let name = file.file_name().unwrap().to_str().unwrap();
    fs::write(&file, "one\ntwo\nchanged\n").unwrap();
    let patch = diff(&repo.0, name, false).unwrap().text;
    assert_eq!(patch_paths(&patch), [name]);
    apply_hunk(&file, &patch, HunkTarget::Index, false).unwrap();
    assert_eq!(show(&file, "INDEX").unwrap(), b"one\ntwo\nchanged\n");
    assert_eq!(fs::read(&file).unwrap(), b"one\ntwo\nchanged\n");
    apply_hunk(&file, &patch, HunkTarget::WorkTree, true).unwrap();
    assert_eq!(fs::read(&file).unwrap(), b"one\ntwo\nthree\n");
    assert_eq!(show(&file, "INDEX").unwrap(), b"one\ntwo\nchanged\n");
}

#[test]
fn patch_paths_lists_both_sides() {
    let patch = "diff --git a/left b/right\n--- a/left\n+++ b/right\n--- /dev/null\n+++ b/new\n";
    assert_eq!(patch_paths(patch), ["left", "new", "right"]);
}
