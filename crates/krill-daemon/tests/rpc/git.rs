use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::process::Command;
use std::time::{Duration, Instant};

use krill_protocol::git::{GIT_DIFF, GIT_STATUS};
use serde_json::{Value, json};

use super::{Daemon, Response, channel_id};

#[test]
fn not_a_repository_error() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let empty = daemon.home.join("empty");
    fs::create_dir(&empty).unwrap();
    for (method, params) in [
        (GIT_STATUS, json!({"path":empty})),
        (
            GIT_DIFF,
            json!({"path":empty,"file":"sample","staged":false}),
        ),
    ] {
        let error = client.request(method, params).unwrap_err();
        assert_eq!(
            (error.code, error.message.as_str()),
            (-32014, "not_a_repository")
        );
    }
}

#[test]
fn diff_large_rpc_response_is_truncated() {
    let mut daemon = Daemon::new();
    let repo = daemon.home.join("repo");
    fs::create_dir(&repo).unwrap();
    assert!(
        Command::new("git")
            .arg("init")
            .current_dir(&repo)
            .output()
            .unwrap()
            .status
            .success()
    );
    fs::write(repo.join("large"), "\"\t".repeat(1 << 20)).unwrap();
    let mut client = daemon.client();
    let patch = client.call(GIT_DIFF, json!({"path":repo,"file":"large","staged":false}));
    assert_eq!(patch["truncated"], true);
    assert!(
        patch
            .get("text")
            .and_then(Value::as_str)
            .is_some_and(|text| text.len() > 100_000)
    );
}

use std::path::{Path, PathBuf};

use super::{Client, editor::project, editor_docs::subscribe};

#[expect(
    clippy::unwrap_used,
    reason = "The disposable repository must accept its fixture commit"
)]
fn run_git(repo: &Path, args: &[&str]) {
    let command = Command::new("git")
        .args([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
        ])
        .args(args)
        .current_dir(repo)
        .output()
        .unwrap();
    assert!(
        command.status.success(),
        "{}",
        String::from_utf8_lossy(&command.stderr)
    );
}

#[expect(
    clippy::unwrap_used,
    reason = "Git tests need a real tracked text and binary file"
)]
fn fixture(daemon: &Daemon, client: &mut Client) -> PathBuf {
    let repo = project(daemon, client);
    fs::write(repo.join("file"), "one\ntwo\n").unwrap();
    fs::write(repo.join("other"), "other").unwrap();
    fs::write(repo.join("binary"), b"a\0b").unwrap();
    run_git(&repo, &["add", "-A"]);
    run_git(&repo, &["commit", "-m", "fixture"]);
    repo
}

#[test]
fn blame_over_rpc() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let file = fixture(&daemon, &mut client).join("file");
    let result = client.call("git.blame", json!({"path":file}));
    assert_eq!(result["lines"].as_array().unwrap().len(), 2);
    assert_eq!(result["lines"][0]["line"], 0);
    assert_eq!(result["lines"][1]["author"], "Fixture");
    assert!(result["lines"][1]["time"].as_str().unwrap().contains('T'));
}

#[test]
fn log_file_over_rpc_limits() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let repo = fixture(&daemon, &mut client);
    let file = repo.join("file");
    fs::write(&file, "new").unwrap();
    run_git(&repo, &["commit", "-am", "second"]);
    let result = client.call("git.log_file", json!({"path":file,"limit":1}));
    let commits = result["commits"].as_array().unwrap();
    assert_eq!(commits.len(), 1);
    assert_eq!(commits[0]["subject"], "second");
    assert!(commits[0]["time"].as_str().unwrap().contains('T'));
}

#[test]
fn show_head_after_edit() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let file = fixture(&daemon, &mut client).join("file");
    fs::write(&file, "working").unwrap();
    assert_eq!(
        client.call("git.show", json!({"path":file,"commit":"HEAD"}))["text"],
        "one\ntwo\n"
    );
    fs::remove_file(&file).unwrap();
    assert_eq!(
        client.call("git.show", json!({"path":file,"commit":"HEAD"}))["text"],
        "one\ntwo\n"
    );
}

#[test]
fn show_maps_unknown_commit_and_binary_errors() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let repo = fixture(&daemon, &mut client);
    assert_eq!(
        client
            .request(
                "git.show",
                json!({"path":repo.join("file"),"commit":"deadbeef"})
            )
            .unwrap_err()
            .message,
        "not_found"
    );
    assert_eq!(
        client
            .request(
                "git.show",
                json!({"path":repo.join("binary"),"commit":"HEAD"})
            )
            .unwrap_err()
            .message,
        "fs_binary"
    );
    assert_eq!(
        client
            .request(
                "git.show",
                json!({"path":daemon.home.join("outside"),"commit":"HEAD"})
            )
            .unwrap_err()
            .message,
        "fs_forbidden"
    );
}

#[expect(
    clippy::unwrap_used,
    reason = "The Git fixture needs a working-tree patch"
)]
fn patch(client: &mut Client, repo: &Path, name: &str) -> Value {
    fs::write(repo.join(name), "edited\n").unwrap();
    client
        .call("git.diff", json!({"path":repo,"file":name,"staged":false}))
        .get("text")
        .unwrap()
        .clone()
}

#[test]
fn stage_hunk_rejects_patch_for_other_file() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let repo = fixture(&daemon, &mut client);
    let patch = patch(&mut client, &repo, "other");
    let error = client
        .request(
            "git.stage_hunk",
            json!({"key":{"request_id":"stage"},"path":repo.join("file"),"patch":patch}),
        )
        .unwrap_err();
    assert_eq!(error.message, "invalid_params");
}

#[test]
fn stage_then_status_shows_staged() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let repo = fixture(&daemon, &mut client);
    let patch = patch(&mut client, &repo, "file");
    let stage = json!({"key":{"request_id":"stage"},"path":repo.join("file"),"patch":patch});
    let _staged = client.call("git.stage_hunk", stage.clone());
    let _replayed = client.call("git.stage_hunk", stage);
    let result = client.call("git.status", json!({"path":repo}));
    assert_eq!(result["entries"][0]["index"], "M");
}

#[test]
fn revert_hunk_on_dirty_open_doc_is_edit_conflict() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let repo = fixture(&daemon, &mut client);
    let diff = patch(&mut client, &repo, "file");
    let path = repo.join("file");
    let _opened = client.call("doc.open", json!({"path":path}));
    let _lease = client.call(
        "doc.lease",
        json!({"key":{"request_id":"lease"},"path":path}),
    );
    let _changed = client.call("doc.change", json!({"key":{"request_id":"change"},"path":path,"version":1,"changes":[{"text":"unsaved"}]}));
    assert_eq!(
        client
            .request(
                "git.revert_hunk",
                json!({"key":{"request_id":"revert"},"path":path,"patch":diff})
            )
            .unwrap_err()
            .message,
        "edit_conflict"
    );
    assert_eq!(fs::read(&path).unwrap(), b"edited\n");
}

#[test]
fn revert_hunk_reloads_clean_open_doc() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let repo = fixture(&daemon, &mut client);
    let diff = patch(&mut client, &repo, "file");
    let path = repo.join("file");
    let mut viewer = daemon.client();
    let _opened = viewer.call("doc.open", json!({"path":path}));
    let channel = subscribe(&mut viewer);
    let _reverted = client.call(
        "git.revert_hunk",
        json!({"key":{"request_id":"revert"},"path":path,"patch":diff}),
    );
    assert_eq!(viewer.event(channel)["kind"], "disk");
    assert_eq!(
        viewer.call("doc.open", json!({"path":path}))["text"],
        "one\ntwo\n"
    );
}

#[test]
fn revert_hunk_does_not_block_unrelated_doc_open() {
    let mut daemon = Daemon::stopped();
    let bin = daemon.home.join("git-shim");
    fs::create_dir(&bin).unwrap();
    let shim = bin.join("git");
    fs::write(
        &shim,
        r#"#!/bin/sh
case " $* " in
  *" apply --reverse "*)
    touch "$KRILL_TEST_GIT_GATE.started"
    tries=0
    while [ ! -f "$KRILL_TEST_GIT_GATE.release" ] && [ "$tries" -lt 300 ]; do
      sleep 0.01
      tries=$((tries + 1))
    done
    ;;
esac
PATH="$KRILL_TEST_REAL_PATH" exec git "$@"
"#,
    )
    .unwrap();
    fs::set_permissions(&shim, fs::Permissions::from_mode(0o700)).unwrap();
    let real_path = std::env::var_os("PATH").unwrap();
    let path = std::env::join_paths(std::iter::once(bin).chain(std::env::split_paths(&real_path)))
        .unwrap();
    daemon.start_configured("rpc-test", |command, home| {
        let _env = command
            .env("PATH", path)
            .env("KRILL_TEST_REAL_PATH", real_path)
            .env("KRILL_TEST_GIT_GATE", home.join("git-gate"));
    });
    let mut mutator = daemon.client();
    let repo = fixture(&daemon, &mut mutator);
    let file = repo.join("file");
    let diff = patch(&mut mutator, &repo, "file");
    let id = mutator.queue_request(
        "git.revert_hunk",
        json!({"key":{"request_id":"revert"},"path":file,"patch":diff}),
    );
    let mut viewer = daemon.client();
    let started = daemon.home.join("git-gate.started");
    let deadline = Instant::now() + Duration::from_secs(5);
    while !started.exists() {
        assert!(Instant::now() < deadline, "git apply never started");
        std::thread::sleep(Duration::from_millis(10));
    }
    viewer
        .stream
        .set_read_timeout(Some(Duration::from_secs(1)))
        .unwrap();
    let opened = viewer.call("doc.open", json!({"path":repo.join("other")}));
    assert_eq!(opened["text"], "other");
    fs::write(daemon.home.join("git-gate.release"), "").unwrap();
    let reply: Response = serde_json::from_slice(&mutator.channel(0).payload).unwrap();
    assert_eq!(reply.id, id);
    let _result = reply.result.unwrap();
}

fn git(dir: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .current_dir(dir)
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

/// A repository with one commit and an untracked `a.txt`; returns its canonical root.
fn sample_repo(daemon: &Daemon) -> PathBuf {
    let repo = daemon.home.join("sample");
    fs::create_dir(&repo).unwrap();
    for args in [
        &["init", "-q", "-b", "main"][..],
        &["config", "user.name", "Fixture"],
        &["config", "user.email", "fixture@example.invalid"],
        &["config", "commit.gpgsign", "false"],
    ] {
        let _out = git(&repo, args);
    }
    fs::write(repo.join("base.txt"), "base").unwrap();
    let _added = git(&repo, &["add", "base.txt"]);
    let _committed = git(&repo, &["commit", "-q", "-m", "base"]);
    fs::write(repo.join("a.txt"), "a").unwrap();
    repo.canonicalize().unwrap()
}

fn wait_for(client: &mut Client, events: u32, expected: &Value) {
    loop {
        if &client.event(events) == expected {
            return;
        }
    }
}

#[test]
fn stage_commit_job_and_events() {
    let mut daemon = Daemon::new();
    let repo = sample_repo(&daemon);
    let root = json!(repo.to_string_lossy());
    let mut client = daemon.client();
    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let _staged = client.call("git.stage", json!({"path": repo, "files": ["a.txt"]}));
    wait_for(
        &mut client,
        events,
        &json!({"type": "git_changed", "root": root}),
    );
    let job = client.call("git.commit", json!({"path": repo, "message": "msg"}))["job"]
        .as_u64()
        .unwrap();
    wait_for(
        &mut client,
        events,
        &json!({"type": "git_job", "job": job, "root": root}),
    );
    let result = client.call("git.job", json!({"path": repo, "job": job}));
    assert_eq!(result["running"], false);
    assert_eq!(result["outcome"]["kind"], "commit");
    assert_eq!(result["outcome"]["commit"]["subject"], "msg");
    let log = client.call("git.log", json!({"path": repo, "limit": 1}));
    assert_eq!(log["commits"][0]["subject"], "msg");
}

#[test]
fn retried_request_returns_cached_result() {
    let mut daemon = Daemon::new();
    let repo = sample_repo(&daemon);
    let _branched = git(&repo, &["switch", "-q", "-c", "side"]);
    fs::write(repo.join("b.txt"), "b").unwrap();
    let _added = git(&repo, &["add", "b.txt"]);
    let _committed = git(&repo, &["commit", "-q", "-m", "side"]);
    let side = git(&repo, &["rev-parse", "HEAD"]).trim().to_owned();
    let _back = git(&repo, &["switch", "-q", "main"]);
    let mut client = daemon.client();
    let params = json!({"path": repo, "commits": [side], "request_id": "r1"});
    let first = client.call("git.cherry_pick", params.clone());
    let second = client.call("git.cherry_pick", params);
    assert_eq!(first["kind"], "done");
    assert_eq!(first, second);
    let log = client.call("git.log", json!({"path": repo}));
    assert_eq!(log["commits"].as_array().unwrap().len(), 2);
}

#[cfg(unix)]
#[test]
fn second_write_while_job_runs_is_busy() {
    use std::os::unix::fs::PermissionsExt;
    let mut daemon = Daemon::new();
    let repo = sample_repo(&daemon);
    let hook = repo.join(".git/hooks/pre-commit");
    fs::write(&hook, "#!/bin/sh\nsleep 3\n").unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    let _added = git(&repo, &["add", "a.txt"]);
    let mut client = daemon.client();
    let _job = client.call("git.commit", json!({"path": repo, "message": "slow"}));
    let error = client
        .request("git.stage", json!({"path": repo, "files": ["a.txt"]}))
        .unwrap_err();
    assert_eq!(error.message, "git_busy");
}

#[test]
fn commit_with_empty_stage_fails_immediately() {
    let mut daemon = Daemon::new();
    let repo = sample_repo(&daemon);
    let mut client = daemon.client();
    let error = client
        .request("git.commit", json!({"path": repo, "message": "x"}))
        .unwrap_err();
    assert_eq!(error.message, "nothing_to_commit");
}

#[test]
fn unknown_job_is_not_found() {
    let mut daemon = Daemon::new();
    let repo = sample_repo(&daemon);
    let mut client = daemon.client();
    let error = client
        .request("git.job", json!({"path": repo, "job": 99}))
        .unwrap_err();
    assert_eq!(error.message, "not_found");
}

#[test]
fn pr_without_gh_is_unavailable() {
    let mut daemon = Daemon::stopped();
    daemon.start_configured("rpc-test", |command, _| {
        let _command = command.env("KRILL_GH", "");
    });
    let repo = sample_repo(&daemon);
    let mut client = daemon.client();
    let error = client.request("git.pr", json!({"path": repo})).unwrap_err();
    assert_eq!(error.message, "gh_unavailable");
}

#[test]
fn retried_commit_returns_same_job() {
    let mut daemon = Daemon::new();
    let repo = sample_repo(&daemon);
    let _added = git(&repo, &["add", "a.txt"]);
    let mut client = daemon.client();
    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let params = json!({"path": repo, "message": "once", "request_id": "c1"});
    let first = client.call("git.commit", params.clone());
    let job = first["job"].as_u64().unwrap();
    loop {
        let event = client.event(events);
        if event["type"] == "git_job" && event["job"] == job {
            break;
        }
    }
    // The index is clean now; a resend must still get the first reply.
    assert_eq!(client.call("git.commit", params), first);
}

#[test]
fn git_watch_observes_external_status_changes() {
    let mut daemon = Daemon::new();
    let repo = sample_repo(&daemon);
    fs::create_dir(repo.join("nested")).unwrap();
    fs::write(repo.join("nested/tracked"), "base").unwrap();
    let _out = git(&repo, &["add", "nested"]);
    let _out = git(&repo, &["commit", "-qm", "nested"]);
    let mut client = daemon.client();
    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let _watch = client.call("git.watch_status", json!({"root": repo}));
    let expected = json!({"type": "git_changed", "root": repo});

    fs::write(repo.join("nested/tracked"), "external edit").unwrap();
    wait_for(&mut client, events, &expected);
    let _out = git(&repo, &["add", "nested/tracked"]);
    wait_for(&mut client, events, &expected);
    let _out = git(&repo, &["commit", "-qm", "external edit"]);
    wait_for(&mut client, events, &expected);
}

#[test]
fn git_watch_delivers_the_trailing_refresh_after_index_unlock() {
    use std::io::{ErrorKind, Read};
    use std::time::Duration;

    let mut daemon = Daemon::new();
    let repo = sample_repo(&daemon);
    let mut client = daemon.client();
    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let registered = client.call("git.watch_status", json!({"root": repo}));
    assert_eq!(registered["incomplete"], false);

    let lock = repo.join(".git/index.lock");
    fs::write(&lock, b"").unwrap();
    fs::write(repo.join("a.txt"), "first").unwrap();
    fs::write(repo.join("base.txt"), "second").unwrap();
    client
        .stream
        .set_read_timeout(Some(Duration::from_millis(650)))
        .unwrap();
    let failure = client.stream.read(&mut [0; 1]).unwrap_err();
    assert!(matches!(
        failure.kind(),
        ErrorKind::WouldBlock | ErrorKind::TimedOut
    ));

    // The lock release alone is enough even when no subsequent status path changes.
    fs::remove_file(lock).unwrap();
    client
        .stream
        .set_read_timeout(Some(super::TIMEOUT))
        .unwrap();
    wait_for(
        &mut client,
        events,
        &json!({"type": "git_changed", "root": repo}),
    );
}

#[test]
fn git_watch_observes_linked_worktree_refs_in_the_common_directory() {
    let mut daemon = Daemon::new();
    let repo = sample_repo(&daemon);
    let linked = daemon.home.join("linked");
    let _linked = git(
        &repo,
        &["worktree", "add", "-qb", "linked", linked.to_str().unwrap()],
    );
    let linked = linked.canonicalize().unwrap();
    let mut client = daemon.client();
    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let registered = client.call("git.watch_status", json!({"root": linked}));
    assert_eq!(registered["incomplete"], false);
    let _ref = git(&repo, &["update-ref", "refs/heads/external", "HEAD"]);
    wait_for(
        &mut client,
        events,
        &json!({"type": "git_changed", "root": linked}),
    );
}

#[test]
fn git_watch_covers_new_directories_before_refreshing_status() {
    let mut daemon = Daemon::new();
    let repo = sample_repo(&daemon);
    let mut client = daemon.client();
    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let registered = client.call("git.watch_status", json!({"root": repo}));
    assert_eq!(registered["incomplete"], false);

    let new = repo.join("new");
    fs::create_dir(&new).unwrap();
    fs::write(new.join("child"), "created").unwrap();
    let expected = json!({"type": "git_changed", "root": repo});
    wait_for(&mut client, events, &expected);
    fs::write(new.join("child"), "edited in place").unwrap();
    wait_for(&mut client, events, &expected);
}
