use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use krill_protocol::api::{AgentKind, LsResult, RunResult, TermState};
use krill_protocol::errors;
use krill_protocol::worktree::{
    Repo, RepoListResult, Worktree, WorktreeCreateResult, WorktreeListResult, WorktreeRmResult,
};
use serde::de::DeserializeOwned;
use serde_json::Value;

use super::fixture::{Fixture, json, json_result, text, until};

struct Project {
    fixture: Fixture,
    root: PathBuf,
}

impl Project {
    fn new() -> Self {
        let fixture = Fixture::new();
        let root = fixture.home.join("source");
        fs::create_dir(&root).unwrap();
        let project = Self { fixture, root };
        drop(project.git(&["init", "-b", "main"]));
        drop(project.git(&[
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "user.name=Krill Test",
            "commit",
            "--allow-empty",
            "-m",
            "initial",
        ]));
        project
    }

    fn command(&self, cwd: &Path) -> Command {
        let mut cmd = self.fixture.cli();
        let _ = cmd
            .current_dir(cwd)
            .env("KRILL_WORKTREES", self.fixture.home.join("worktrees"))
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env_remove("KRILL_TERMINAL_ID");
        cmd
    }

    fn git(&self, args: &[&str]) -> String {
        text(
            Command::new("git")
                .current_dir(&self.root)
                .args(args)
                .env("HOME", &self.fixture.home)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .output()
                .unwrap(),
        )
    }

    fn call<T: DeserializeOwned>(&self, args: &[&str]) -> T {
        Self::result(self.command(&self.root), args)
    }

    fn result<T: DeserializeOwned>(mut command: Command, args: &[&str]) -> T {
        json_result(&text(command.args(args).arg("--json").output().unwrap()))
    }

    fn error(&self, cwd: &Path, args: &[&str]) -> String {
        let output = self.command(cwd).args(args).arg("--json").output().unwrap();
        assert!(!output.status.success());
        let result: Value = json(&String::from_utf8(output.stdout).unwrap());
        assert_eq!(result.get("ok").and_then(Value::as_bool), Some(false));
        result
            .pointer("/error/code")
            .and_then(Value::as_str)
            .unwrap()
            .into()
    }

    fn register(&self) -> Repo {
        self.call(&["repo", "add", "."])
    }

    fn create(&self, name: &str, extra: &[&str]) -> WorktreeCreateResult {
        let mut args = vec!["worktree", "create", name];
        args.extend(extra);
        self.call(&args)
    }
}

#[test]
fn repo_worktree_lifecycle() {
    let project = Project::new();
    let repo = project.register();
    assert_eq!(repo.path, project.root.canonicalize().unwrap());
    assert_eq!(repo.default_branch, "main");
    assert_eq!(project.register(), repo);
    let repos: RepoListResult = project.call(&["repo", "list"]);
    assert_eq!(repos.repos, std::slice::from_ref(&repo));
    assert_eq!(project.call::<Repo>(&["repo", "show"]), repo);

    drop(project.git(&["branch", "base-branch"]));
    let configured: Repo = project.call(&["repo", "set-base", "base-branch"]);
    assert_eq!(configured.base.as_deref(), Some("base-branch"));
    let first = project.create("New Feature", &[]);
    assert_eq!(first.worktree.branch, "new-feature");
    assert_eq!(first.worktree.base, "base-branch");
    let selector = format!("id:{}", first.worktree.id);
    let second = project.create("New Feature", &["--base", "main", "--parent", &selector]);
    assert_eq!(second.worktree.branch, "new-feature-2");
    assert_eq!(second.worktree.base, "main");
    assert_eq!(second.worktree.parent_id, Some(first.worktree.id));
    assert!(
        first.worktree.path.starts_with(
            project
                .fixture
                .home
                .join("worktrees")
                .canonicalize()
                .unwrap()
        )
    );
    let listed: WorktreeListResult = project.call(&["worktree", "list", "--repo", "source"]);
    assert_eq!(
        listed.worktrees,
        [first.worktree.clone(), second.worktree.clone()]
    );

    check_selectors_and_metadata(&project, &first.worktree, &second.worktree);
    check_removal(&project, &first.worktree, &second.worktree);
}

fn check_selectors_and_metadata(project: &Project, first: &Worktree, second: &Worktree) {
    let nested = second.path.join("nested");
    fs::create_dir(&nested).unwrap();
    let current: Worktree = Project::result(project.command(&nested), &["worktree", "current"]);
    assert_eq!(current, *second);
    assert_eq!(
        project.call::<Worktree>(&["worktree", "show", "branch:new-feature"]),
        *first
    );
    let blocked = project.error(&nested, &["worktree", "rm", "current"]);
    assert_eq!(blocked, errors::INVALID_PARAMS);
    assert!(nested.is_dir());
    let updated: Worktree = project.call(&[
        "worktree",
        "set",
        "name:new-feature-2",
        "--comment",
        "ready for review",
        "--status",
        "ready",
        "--display-name",
        "Feature 2",
    ]);
    assert_eq!(updated.comment.as_deref(), Some("ready for review"));
    assert_eq!(updated.status.as_deref(), Some("ready"));
    assert_eq!(updated.display_name.as_deref(), Some("Feature 2"));
}

fn check_removal(project: &Project, first: &Worktree, second: &Worktree) {
    fs::write(second.path.join("untracked"), "").unwrap();
    let dirty = project.error(&project.root, &["worktree", "rm", "new-feature-2"]);
    assert_eq!(dirty, errors::GIT_FAILED);
    let removed: WorktreeRmResult = project.call(&["worktree", "rm", "new-feature"]);
    assert!(!removed.branch_deleted);
    assert!(!first.path.exists());
    assert_eq!(
        project.git(&["branch", "--list", "new-feature"]).trim(),
        "new-feature"
    );

    let child: Worktree = project.call(&["worktree", "show", "new-feature-2"]);
    assert_eq!(child.parent_id, None);
    let removed: WorktreeRmResult = project.call(&[
        "worktree",
        "rm",
        "new-feature-2",
        "--force",
        "--delete-branch",
    ]);
    assert!(removed.branch_deleted);
    assert!(!second.path.exists());
    assert!(
        project
            .git(&["branch", "--list", "new-feature-2"])
            .is_empty()
    );
    assert!(
        project
            .call::<WorktreeListResult>(&["worktree", "list"])
            .worktrees
            .is_empty()
    );
}

#[test]
fn worktree_remove_closes_live_terminals() {
    let project = Project::new();
    let _repo = project.register();
    let tree = project.create("close-term", &["--setup", "skip"]).worktree;
    let terminal: RunResult = json_result(&text(
        project
            .command(&tree.path)
            .args(["--json", "terminal", "create", "--", "/bin/sleep", "30"])
            .output()
            .unwrap(),
    ));
    let running = project.fixture.term();
    assert_eq!(running.id, terminal.id);
    assert_eq!(running.state, TermState::Running);
    let removed: WorktreeRmResult = project.call(&["worktree", "rm", "close-term"]);
    assert_eq!(removed.id, tree.id);
    let terms: LsResult = project.call(&["terminal", "list"]);
    assert!(terms.terms.is_empty());
}

#[test]
fn worktree_remove_refuses_replaced_registration() {
    let project = Project::new();
    let _repo = project.register();
    let tree = project.create("old-tree", &["--setup", "skip"]).worktree;
    let path = tree.path.to_str().unwrap();
    drop(project.git(&["worktree", "remove", path]));
    drop(project.git(&["worktree", "add", "-b", "replacement", path, "main"]));
    assert_eq!(
        project.error(&project.root, &["worktree", "rm", "old-tree", "--force"]),
        errors::GIT_FAILED
    );
    assert!(tree.path.exists());
}

#[test]
fn worktree_remove_preserves_branch_moved_after_git_removal() {
    let project = Project::new();
    let wrapper = project.fixture.home.join("git");
    fs::write(
        &wrapper,
        r#"#!/bin/sh
export PATH="${PATH#*:}"
if [ "$1 $2" = "worktree remove" ]; then
    git "$@" && git update-ref refs/heads/race refs/heads/main
    exit $?
fi
exec git "$@"
"#,
    )
    .unwrap();
    fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o700)).unwrap();
    let mut paths = vec![project.fixture.home.clone()];
    paths.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap()));
    let mut register = project.command(&project.root);
    let _command = register.env("PATH", std::env::join_paths(paths).unwrap());
    let _repo: Repo = Project::result(register, &["repo", "add", "."]);

    let tree = project.create("race", &["--setup", "skip"]).worktree;
    drop(project.git(&[
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "user.name=Krill Test",
        "commit",
        "--allow-empty",
        "-m",
        "moved branch tip",
    ]));
    let result: WorktreeRmResult = project.call(&["worktree", "rm", "race", "--delete-branch"]);
    assert!(!tree.path.exists());
    assert!(!result.branch_deleted);
    assert!(
        result
            .warnings
            .iter()
            .any(|warning| warning.contains("tip changed"))
    );
    assert_eq!(
        project.git(&["rev-parse", "refs/heads/race"]),
        project.git(&["rev-parse", "refs/heads/main"]),
    );
}

#[test]
fn worktree_create_replays_receipt_and_runs_setup_once() {
    let project = Project::new();
    let _repo = project.register();
    fs::write(
        project.root.join("krill.toml"),
        r#"[worktree]
setup = """printf '%s\\n' "$KRILL_WORKTREE" >> setup-result"""
"#,
    )
    .unwrap();
    let first = project.create("receipt", &["--request-id", "create-once"]);
    let retry = project.create("receipt", &["--request-id", "create-once"]);
    assert_eq!(retry, first);
    assert_eq!(first.worktree.base, "main");
    assert!(
        first
            .warnings
            .iter()
            .any(|warning| warning.starts_with("git fetch:"))
    );
    let marker = first.worktree.path.join("setup-result");
    until(|| project.fixture.term().state == TermState::Exited);
    assert_eq!(
        fs::read_to_string(marker).unwrap(),
        format!("{}\n", first.worktree.id)
    );
    let terminal = project.fixture.term();
    assert_eq!(Some(terminal.id), first.setup_terminal);
    assert_eq!(terminal.label.as_deref(), Some("setup"));
    assert_eq!(terminal.cwd.as_ref(), Some(&first.worktree.path));
    assert_eq!(terminal.worktree, Some(first.worktree.id));
    let listed: WorktreeListResult = project.call(&["worktree", "list"]);
    assert_eq!(listed.worktrees, [first.worktree]);
    let conflict = project.error(
        &project.root,
        &[
            "worktree",
            "create",
            "different",
            "--request-id",
            "create-once",
        ],
    );
    assert_eq!(conflict, errors::REQUEST_CONFLICT);
    let skipped = project.create("skip-setup", &["--setup", "skip"]);
    assert_eq!(skipped.setup_terminal, None);
    assert!(!skipped.worktree.path.join("setup-result").exists());
}

#[test]
fn worktree_agent_launch_sets_trust_cwd_and_environment() {
    let project = Project::new();
    let _repo = project.register();
    let home = &project.fixture.home;
    fs::write(
        home.join(".claude.json"),
        r#"{"keep":1.000e+00,"projects":{}}"#,
    )
    .unwrap();
    let claude: Value = Project::result(
        fake_agent(&project, "claude"),
        &[
            "worktree",
            "create",
            "claude-job",
            "--agent",
            "claude",
            "--agent-arg=--worktree-extra",
            "--prompt",
            "hello Claude",
            "--model",
            "test-model",
        ],
    );
    let worktree: Worktree = project.call(&["worktree", "show", "claude-job"]);
    check_agent(&project, &worktree, AgentKind::Claude, "hello Claude");
    let argv = fs::read_to_string(home.join("claude-result")).unwrap();
    assert!(argv.contains("--worktree-extra\n--model\n"));
    assert!(!argv.contains("--dangerously-skip-permissions\n"));
    assert_eq!(
        claude.get("agent_terminal").and_then(Value::as_u64),
        Some(u64::from(project.fixture.term().id))
    );
    let settings = fs::read_to_string(home.join(".claude.json")).unwrap();
    assert!(settings.contains("1.000e+00"));
    let settings: Value = json(&settings);
    assert_eq!(
        settings
            .get("projects")
            .and_then(|projects| projects.get(worktree.path.to_str().unwrap()))
            .and_then(|project| project.get("hasTrustDialogAccepted"))
            .and_then(Value::as_bool),
        Some(true)
    );

    fs::create_dir(home.join(".codex")).unwrap();
    fs::write(
        home.join(".codex/auth.json"),
        r#"{"OPENAI_API_KEY":"fake"}"#,
    )
    .unwrap();
    fs::write(home.join("prompt.txt"), "hello Codex").unwrap();
    let codex: RunResult = Project::result(
        fake_agent(&project, "codex"),
        &[
            "agent",
            "launch",
            "--agent",
            "codex",
            "--worktree",
            "name:claude-job",
            "--prompt-file",
            home.join("prompt.txt").to_str().unwrap(),
            "--model",
            "test-model",
        ],
    );
    check_agent(&project, &worktree, AgentKind::Codex, "hello Codex");
    assert_eq!(codex.id, project.fixture.term().id);
    let config = fs::read_to_string(home.join("agents/codex-home/config.toml")).unwrap();
    let config: toml::Value = toml::from_str(&config).unwrap();
    assert_eq!(
        config
            .get("projects")
            .and_then(|projects| projects.get(worktree.path.to_str().unwrap()))
            .and_then(|project| project.get("trust_level"))
            .and_then(toml::Value::as_str),
        Some("trusted")
    );
}

fn fake_agent(project: &Project, agent: &str) -> Command {
    let bin = project.fixture.home.join("bin");
    fs::create_dir_all(&bin).unwrap();
    let script = bin.join(agent);
    fs::write(&script,
        "#!/bin/sh\nprintf '%s\\n' \"$PWD\" \"$KRILL_WORKTREE\" \"$@\" > \"$HOME/${0##*/}-result\"\n",
    ).unwrap();
    fs::set_permissions(script, fs::Permissions::from_mode(0o700)).unwrap();
    let mut cmd = project.command(&project.root);
    let _ = cmd
        .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
        .env_remove("CODEX_HOME")
        .env("KRILL_WORKTREE", "9999");
    cmd
}

fn check_agent(project: &Project, worktree: &Worktree, agent: AgentKind, prompt: &str) {
    until(|| project.fixture.term().state == TermState::Exited);
    let terminal = project.fixture.term();
    assert_eq!(terminal.cwd.as_ref(), Some(&worktree.path));
    assert_eq!(terminal.worktree, Some(worktree.id));
    assert_eq!(terminal.agent, Some(agent));
    let name = match agent {
        AgentKind::Claude => "claude",
        AgentKind::Codex => "codex",
    };
    let path = project.fixture.home.join(format!("{name}-result"));
    let data = fs::read_to_string(path).unwrap();
    let mut lines = data.lines();
    assert_eq!(lines.next(), worktree.path.to_str());
    assert_eq!(lines.next(), Some(worktree.id.to_string().as_str()));
    assert!(data.contains("--model\ntest-model\n--\n"));
    assert_eq!(lines.last(), Some(prompt));
}

#[test]
fn orchestration_new_worktree_inherits_managed_parent() {
    let project = Project::new();
    let _repo = project.register();
    let parent = project.create("coordinator", &["--setup", "skip"]).worktree;
    let coordinator: RunResult = json_result(&text(
        project
            .command(&parent.path)
            .args(["terminal", "create", "--json", "--", "/bin/cat"])
            .output()
            .unwrap(),
    ));
    let dir = project.fixture.home.join("worker-bin");
    fs::create_dir(&dir).unwrap();
    let claude = dir.join("claude");
    fs::write(
        &claude,
        "#!/bin/sh\nprintf '%s\\n' \"$KRILL_WORKTREE\"\nexec /bin/cat\n",
    )
    .unwrap();
    fs::set_permissions(claude, fs::Permissions::from_mode(0o700)).unwrap();
    let mut command = project.command(&parent.path);
    let _command = command.env("PATH", format!("{}:/usr/bin:/bin", dir.display()));
    let started: Value = Project::result(
        command,
        &[
            "orchestration",
            "worker-start",
            "--terminal",
            &coordinator.id.to_string(),
            "--agent",
            "claude",
            "--worktree",
            "new",
            "--keep-open",
            "--spec",
            "test worktree",
        ],
    );
    let worker_worktree = started["worktree"].as_i64().unwrap();
    let child: Worktree = project.call(&["worktree", "show", &format!("id:{worker_worktree}")]);
    assert_eq!(child.parent_id, Some(parent.id));
    assert_eq!(started["cwd"], child.path.to_str().unwrap());
}
