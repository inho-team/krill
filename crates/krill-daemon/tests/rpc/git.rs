use std::fs;
use std::process::Command;

use krill_protocol::git::{GIT_DIFF, GIT_STATUS};
use serde_json::{Value, json};

use super::{Client, Daemon, channel_id};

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

fn git(dir: &std::path::Path, args: &[&str]) -> String {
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
fn sample_repo(daemon: &Daemon) -> std::path::PathBuf {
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
