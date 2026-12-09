//! Exercises Git and worktree rules in subprocesses with isolated configuration.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU32, Ordering};

use krill_core::git;
use krill_core::worktree::{self, Occupied, Record, Selector, WorktreeError};
use krill_protocol::errors::{GIT_FAILED, NOT_FOUND, SELECTOR_AMBIGUOUS};

static NEXT: AtomicU32 = AtomicU32::new(0);

struct TestHome(PathBuf);

impl Drop for TestHome {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

#[expect(
    clippy::expect_used,
    reason = "reports failures setting up the test subprocess"
)]
fn isolated(test: &str, body: impl FnOnce(&Path)) {
    if let Some(home) = env::var_os("KRILL_GIT_TEST_HOME") {
        body(Path::new(&home));
        return;
    }
    let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
    let directory = env::temp_dir().join(format!("krill-git-{}-{sequence}", std::process::id()));
    fs::create_dir(&directory).expect("test home");
    let home = TestHome(directory.canonicalize().expect("absolute test home"));
    let output = Command::new(env::current_exe().expect("test executable"))
        .args(["--exact", test, "--nocapture"])
        .env("HOME", &home.0)
        .env("USERPROFILE", &home.0)
        .env("XDG_CONFIG_HOME", &home.0)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env_remove("GIT_CONFIG_GLOBAL")
        .env_remove("KRILL_WORKTREES")
        .env("KRILL_GIT_TEST_HOME", &home.0)
        .output()
        .expect("isolated test");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&[output.stdout, output.stderr].concat())
    );
}

#[expect(
    clippy::expect_used,
    reason = "test fixture requires the system Git command"
)]
fn command(repo: &Path, args: &[&str]) {
    let output = Command::new("git")
        .current_dir(git::git_path(repo))
        .args(args)
        .output()
        .expect("system git");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

#[expect(
    clippy::expect_used,
    reason = "reports failures creating the test repository"
)]
fn init(repo: &Path, branch: &str) {
    fs::create_dir(repo).expect("repo directory");
    command(repo, &["init", "-b", branch]);
    command(repo, &["config", "user.name", "Krill Test"]);
    command(repo, &["config", "user.email", "test@example.invalid"]);
    command(
        repo,
        &[
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-m",
            "initial",
        ],
    );
}

#[test]
fn git_creates_lists_and_removes_a_worktree() {
    isolated("git_creates_lists_and_removes_a_worktree", |home| {
        let repo = home.join("repo");
        init(&repo, "main");
        let path = home.join("group/two words");
        assert_eq!(
            git::toplevel(&repo)
                .expect("root")
                .canonicalize()
                .expect("absolute root"),
            repo.canonicalize().expect("absolute repo")
        );
        assert_eq!(
            git::current_branch(&repo).expect("branch").as_deref(),
            Some("main")
        );
        git::worktree_add(&repo, &path, "feature", "main").expect("add worktree");
        let absolute_path = path.canonicalize().expect("absolute worktree");
        assert_eq!(
            git::toplevel(&path)
                .expect("linked root")
                .canonicalize()
                .expect("absolute linked root"),
            absolute_path
        );
        let listed = git::worktree_list(&repo).expect("list worktrees");
        assert!(listed.iter().any(|entry| {
            entry.branch.as_deref() == Some("feature")
                && entry
                    .path
                    .canonicalize()
                    .is_ok_and(|path| path == absolute_path)
        }));
        fs::write(path.join("dirty.txt"), "untracked").expect("untracked file");
        let error = git::worktree_remove(&repo, &path, false).expect_err("dirty worktree");
        assert_eq!(error.code(), GIT_FAILED);
        assert_eq!(error.to_string().lines().count(), 1);
        assert!(path.is_dir());
        git::worktree_remove(&repo, &path, true).expect("remove");
        git::branch_delete(&repo, "feature").expect("delete branch");
        assert!(!git::local_branch_exists(&repo, "feature").expect("branch deleted"));
        assert!(!path.exists());
    });
}

#[test]
fn git_prefers_origin_head_and_fetches_its_tracking_branch() {
    isolated(
        "git_prefers_origin_head_and_fetches_its_tracking_branch",
        |home| {
            let repo = home.join("repo");
            let origin = home.join("origin");
            init(&repo, "master");
            init(&origin, "stable");
            assert_eq!(git::default_branch(&repo).expect("fallback"), "master");
            assert!(git::fetch(&repo, "stable").is_some());
            command(&repo, &["config", "init.defaultBranch", "trunk"]);
            assert_eq!(git::default_branch(&repo).expect("configured"), "trunk");
            command(&repo, &["branch", "trunk"]);
            assert_eq!(
                git::local_branches(&repo).expect("all branches"),
                ["master", "trunk"]
            );
            command(
                &repo,
                &[
                    "remote",
                    "add",
                    "origin",
                    git::git_path(&origin).to_str().expect("origin path"),
                ],
            );
            assert!(git::fetch(&repo, "stable").is_none());
            assert!(git::remote_branch_exists(&repo, "stable").expect("remote branch"));
            command(
                &repo,
                &[
                    "symbolic-ref",
                    "refs/remotes/origin/HEAD",
                    "refs/remotes/origin/stable",
                ],
            );
            assert_eq!(git::default_branch(&repo).expect("origin HEAD"), "stable");
            command(&repo, &["checkout", "--detach"]);
            assert_eq!(git::current_branch(&repo).expect("detached"), None);
        },
    );
}

#[test]
fn worktree_names_avoid_occupied_names_branches_and_paths() {
    isolated(
        "worktree_names_avoid_occupied_names_branches_and_paths",
        |home| {
            let root = worktree::root().expect("root");
            assert_eq!(root, home.join("krill/worktrees"));
            let occupied = Occupied {
                names: ["feature-name".into()].into(),
                branches: ["feature-name-2/descendant".into()].into(),
                paths: [root.join("repo/FEATURE-NAME-3")].into(),
            };
            let result = worktree::allocate(&root, "Repo", "../Feature Name", &occupied)
                .expect("allocation");
            assert_eq!(result.name, "feature-name-4");
            assert_eq!(result.branch, result.name);
            assert_eq!(result.path, root.join("repo/feature-name-4"));
            assert_eq!(worktree::sanitize_name("NUL").as_deref(), Ok("wt-nul"));
            assert!(worktree::sanitize_name("../").is_err());
        },
    );
}

#[test]
fn worktree_base_resolves_explicit_remote_and_local() {
    isolated("worktree_base_resolves_explicit_remote_and_local", |home| {
        let repo = home.join("repo");
        init(&repo, "main");
        let exists = |reference: &str| git::ref_exists(&repo, reference);
        assert_eq!(
            worktree::resolve_base(None, "main", exists).expect("local"),
            "main"
        );
        command(&repo, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
        assert_eq!(
            worktree::resolve_base(None, "main", exists).expect("remote"),
            "origin/main"
        );
        assert_eq!(
            worktree::resolve_base(Some("HEAD"), "main", exists).expect("explicit"),
            "HEAD"
        );
        assert!(worktree::resolve_base(Some("missing"), "main", exists).is_err());
    });
}

#[test]
fn worktree_selectors_report_ambiguity_and_find_the_innermost_path() {
    isolated(
        "worktree_selectors_report_ambiguity_and_find_the_innermost_path",
        |home| {
            let parent = home.join("outer");
            let nested = parent.join("nested");
            let records = [
                Record {
                    id: 1,
                    name: "same".into(),
                    branch: "one".into(),
                    path: parent.clone(),
                },
                Record {
                    id: 2,
                    name: "same".into(),
                    branch: "two".into(),
                    path: nested.clone(),
                },
            ];
            let select = |input| {
                let selector = Selector::parse(input)?;
                worktree::select(&records, &selector, &parent)
            };
            assert_eq!(
                select("same").expect_err("ambiguous").code(),
                SELECTOR_AMBIGUOUS
            );
            assert_eq!(select("id:2").expect("ID").path, nested);
            assert_eq!(select("branch:one").expect("branch").path, parent);
            assert_eq!(select("path:./nested").expect("relative path").id, 2);
            assert_eq!(
                select("name:absent").expect_err("missing").code(),
                NOT_FOUND
            );
            assert_eq!(
                worktree::select(&records, &Selector::Current, &nested.join("src"))
                    .expect("current")
                    .id,
                2
            );
            assert_eq!(
                Selector::Current.require_explicit(),
                Err(WorktreeError::CurrentRemoval)
            );
            assert!(Selector::parse("id:-1").is_err());
        },
    );
}

#[test]
fn worktree_setup_reads_krill_toml() {
    isolated("worktree_setup_reads_krill_toml", |home| {
        let file = home.join("krill.toml");
        assert_eq!(worktree::setup::read(home).expect("missing config"), None);
        fs::write(&file, "[worktree]\nsetup = 'printf setup'\n").expect("setup config");
        assert_eq!(
            worktree::setup::read(home).expect("read setup").as_deref(),
            Some("printf setup")
        );
        fs::write(&file, "[worktree]\nsetup = []\n").expect("invalid setup type");
        assert!(worktree::setup::read(home).is_err());
    });
}
