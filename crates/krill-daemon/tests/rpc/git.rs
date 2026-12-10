use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::process::Command;
use std::time::{Duration, Instant};

use krill_protocol::git::{GIT_DIFF, GIT_STATUS};
use serde_json::{Value, json};

use super::{Daemon, Response};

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
