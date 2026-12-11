//! Git source-control operations against disposable repositories.
#![expect(
    clippy::unwrap_used,
    reason = "Fixtures must run real Git commands or fail the test"
)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};

#[path = "git_ops/forge.rs"]
mod forge;
#[path = "git_ops/history.rs"]
mod history;
#[path = "git_ops/pick.rs"]
mod pick;
#[path = "git_ops/write.rs"]
mod write;

/// A throwaway repository on `main`, removed on drop.
struct Repo(PathBuf);

impl Repo {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("krill-git-ops-{}-{n}", std::process::id()));
        drop(fs::remove_dir_all(&dir));
        fs::create_dir_all(dir.join("work")).unwrap();
        let repo = Self(dir);
        repo.git(&["init", "-q", "-b", "main"]);
        // Library calls run plain `git`, so identity and signing live in the repository config.
        for (key, value) in [
            ("user.name", "Fixture"),
            ("user.email", "fixture@example.invalid"),
            ("commit.gpgsign", "false"),
            ("core.autocrlf", "false"),
        ] {
            repo.git(&["config", key, value]);
        }
        repo
    }

    /// Working tree directory.
    fn path(&self) -> PathBuf {
        self.0.join("work")
    }

    /// Adds a bare repository as `origin`.
    fn with_origin() -> Self {
        let repo = Self::new();
        let bare = repo.0.join("origin.git");
        let _created = run_git(
            &repo.0,
            &["init", "-q", "--bare", "-b", "main", "origin.git"],
        );
        repo.git(&["remote", "add", "origin", bare.to_str().unwrap()]);
        repo
    }

    fn git(&self, args: &[&str]) {
        let _stdout = self.out(args);
    }

    /// Runs Git and returns its standard output.
    fn out(&self, args: &[&str]) -> String {
        run_git(&self.path(), args)
    }

    /// Runs Git expecting it to fail, as when a cherry-pick conflicts.
    fn git_fails(&self, args: &[&str]) {
        let output = git_command(&self.path(), args).output().unwrap();
        assert!(
            !output.status.success(),
            "git {args:?} unexpectedly succeeded"
        );
    }

    fn put(&self, file: &str, text: &str) {
        let path = self.path().join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    /// Writes, stages, and commits one file.
    fn commit_file(&self, file: &str, text: &str, message: &str) {
        self.put(file, text);
        self.git(&["add", "--", file]);
        self.git(&["commit", "-q", "-m", message]);
    }

    /// Full name of HEAD.
    fn head(&self) -> String {
        self.out(&["rev-parse", "HEAD"]).trim().to_owned()
    }
}

impl Drop for Repo {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

fn git_command(dir: &Path, args: &[&str]) -> Command {
    let mut command = Command::new("git");
    let _command = command
        .current_dir(dir)
        .env("GIT_AUTHOR_NAME", "Fixture")
        .env("GIT_AUTHOR_EMAIL", "fixture@example.invalid")
        .env("GIT_COMMITTER_NAME", "Fixture")
        .env("GIT_COMMITTER_EMAIL", "fixture@example.invalid")
        .args([
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.autocrlf=false",
            "-c",
            "core.editor=true",
        ])
        .args(args);
    command
}

fn run_git(dir: &Path, args: &[&str]) -> String {
    let output = git_command(dir, args).output().unwrap();
    assert!(
        output.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

/// Builds a cherry-pick conflict on `a.txt`; returns the conflicting commit.
fn cherry_pick_conflict(repo: &Repo) -> String {
    repo.commit_file("a.txt", "base\n", "base");
    repo.git(&["switch", "-q", "-c", "side"]);
    repo.commit_file("a.txt", "side\n", "side edit");
    let side = repo.head();
    repo.git(&["switch", "-q", "main"]);
    repo.commit_file("a.txt", "main\n", "main edit");
    repo.git_fails(&["cherry-pick", &side]);
    side
}
