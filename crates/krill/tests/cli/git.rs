use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use krill_protocol::git::GitStatus;

use super::fixture::{Fixture, json_result, text};

struct Sample {
    fixture: Fixture,
    root: PathBuf,
}

impl Sample {
    fn new() -> Self {
        let fixture = Fixture::new();
        let root = fixture.home.join("src");
        fs::create_dir_all(root.join("sub")).unwrap();
        let sample = Self { fixture, root };
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["config", "user.name", "Fixture"],
            &["config", "user.email", "fixture@example.invalid"],
            &["config", "commit.gpgsign", "false"],
        ] {
            sample.git(args);
        }
        fs::write(sample.root.join("base.txt"), "base").unwrap();
        sample.git(&["add", "base.txt"]);
        sample.git(&["commit", "-q", "-m", "base"]);
        sample
    }

    fn git(&self, args: &[&str]) {
        drop(text(
            Command::new("git")
                .current_dir(&self.root)
                .args(args)
                .output()
                .unwrap(),
        ));
    }

    fn krill(&self, cwd: &Path, args: &[&str]) -> Output {
        self.fixture
            .cli()
            .current_dir(cwd)
            .arg("git")
            .args(args)
            .output()
            .unwrap()
    }
}

#[test]
fn stage_commit_and_log() {
    let sample = Sample::new();
    fs::write(sample.root.join("sub/a.txt"), "a").unwrap();
    // A path relative to a subdirectory still names the right file.
    drop(text(
        sample.krill(&sample.root.join("sub"), &["stage", "a.txt"]),
    ));
    let committed = text(sample.krill(&sample.root, &["commit", "-m", "메시지"]));
    assert!(
        committed.contains("커밋했습니다") && committed.contains("메시지"),
        "{committed}"
    );
    let log = text(sample.krill(&sample.root, &["log", "-n", "1"]));
    assert!(log.contains("메시지"), "{log}");
}

#[test]
fn commit_without_staged_changes_fails() {
    let sample = Sample::new();
    let output = sample.krill(&sample.root, &["commit", "-m", "x"]);
    assert_eq!(output.status.code(), Some(1));
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(stderr.contains("stage한 변경이 없습니다"), "{stderr}");
}

#[test]
fn json_status() {
    let sample = Sample::new();
    fs::write(sample.root.join("new.txt"), "n").unwrap();
    let output = text(
        sample
            .fixture
            .cli()
            .current_dir(&sample.root)
            .args(["--json", "git", "status"])
            .output()
            .unwrap(),
    );
    let status: GitStatus = json_result(&output);
    assert_eq!(status.entries[0].path, "new.txt");
}

#[test]
fn checkout_new_branch_and_status_line() {
    let sample = Sample::new();
    drop(text(
        sample.krill(&sample.root, &["checkout", "-b", "feat"]),
    ));
    let status = text(sample.krill(&sample.root, &["status"]));
    assert!(status.contains("브랜치 feat"), "{status}");
}
