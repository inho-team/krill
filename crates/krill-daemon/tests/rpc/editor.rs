use serde_json::json;

use super::{Daemon, channel_id};

#[test]
fn events_subscribe_still_starts_with_snapshot() {
    let mut daemon = Daemon::new();
    for mut client in [daemon.client(), daemon.client()] {
        let events = channel_id(&client.call("events.subscribe", json!({})));
        assert_eq!(client.event(events), json!({"type":"snapshot","terms":[]}));
    }
}

use std::fs;
use std::path::PathBuf;
use std::process::Command;

use krill_core::editor::file::hash;

use super::Client;

#[expect(
    clippy::unwrap_used,
    reason = "The fixture must create and register a real project"
)]
pub(super) fn project(daemon: &Daemon, client: &mut Client) -> PathBuf {
    let path = daemon.home.join("project");
    fs::create_dir(&path).unwrap();
    let output = Command::new("git")
        .args(["init", "-b", "main"])
        .current_dir(&path)
        .output()
        .unwrap();
    assert!(output.status.success());
    let initial = Command::new("git")
        .args([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-m",
            "initial",
        ])
        .current_dir(&path)
        .output()
        .unwrap();
    assert!(initial.status.success());
    let _repo = client.call("repo.add", json!({"path":path}));
    path
}

fn write_params(
    path: &std::path::Path,
    request_id: &str,
    text: &str,
    base_hash: Option<&str>,
) -> serde_json::Value {
    json!({"key":{"request_id":request_id}, "path":path, "text":text, "base_hash":base_hash})
}

#[test]
fn fs_write_requires_matching_hash() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let file = project(&daemon, &mut client).join("read.txt");
    fs::write(&file, "old").unwrap();
    let read = client.call("fs.read", json!({"path": file}));
    fs::write(&file, "agent").unwrap();
    let error = client
        .request(
            "fs.write",
            write_params(&file, "change", "user", read["hash"].as_str()),
        )
        .unwrap_err();
    assert_eq!(error.message, "fs_conflict");
    assert_eq!(error.data.unwrap()["disk_hash"], hash(b"agent"));
    assert_eq!(fs::read(&file).unwrap(), b"agent");
}

#[test]
fn fs_write_none_base_only_creates() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let file = project(&daemon, &mut client).join("new.txt");
    let created = client.call("fs.write", write_params(&file, "first", "hello", None));
    assert_eq!(created["hash"], hash(b"hello"));
    let error = client
        .request("fs.write", write_params(&file, "second", "again", None))
        .unwrap_err();
    assert_eq!(error.message, "fs_conflict");
    assert_eq!(fs::read(&file).unwrap(), b"hello");
}

#[test]
fn path_outside_projects_and_git_dir_are_forbidden() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    for file in [
        daemon.home.join("outside"),
        project.join(".git/config"),
        project.join("sub/../.git/config"),
    ] {
        for (method, args) in [
            ("fs.read", json!({"path": file})),
            (
                "fs.write",
                write_params(&file, &file.to_string_lossy(), "x", None),
            ),
        ] {
            assert_eq!(
                client.request(method, args).unwrap_err().message,
                "fs_forbidden"
            );
        }
    }
    assert_eq!(
        client
            .request(
                "fs.project_dir",
                json!({"path":daemon.home.join("outside")})
            )
            .unwrap_err()
            .message,
        "fs_forbidden"
    );
}

#[test]
fn symlink_escape_is_forbidden() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    let other = daemon.home.join("outside");
    fs::create_dir(&other).unwrap();
    fs::write(other.join("file"), "outside").unwrap();
    std::os::unix::fs::symlink(&other, project.join("link")).unwrap();
    let file = project.join("link/file");
    assert_eq!(
        client
            .request("fs.read", json!({"path":file}))
            .unwrap_err()
            .message,
        "fs_forbidden"
    );
    let file = project.join("link/new");
    assert_eq!(
        client
            .request("fs.write", write_params(&file, "escape", "x", None))
            .unwrap_err()
            .message,
        "fs_forbidden"
    );
    assert!(!other.join("new").exists());
}

#[test]
fn fs_read_three_megabytes() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let file = project(&daemon, &mut client).join("large");
    fs::write(&file, "x".repeat(3 << 20)).unwrap();
    let read = client.call("fs.read", json!({"path":file}));
    assert_eq!(read["text"].as_str().unwrap().len(), 3 << 20);
    assert_eq!(read["read_only"], false);
}

#[test]
fn fs_read_binary_and_too_large() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let file = project(&daemon, &mut client).join("binary");
    fs::write(&file, b"a\0b").unwrap();
    let read = client.call("fs.read", json!({"path":file}));
    assert_eq!(read["binary"], true);
    assert!(read["text"].is_null());
    fs::File::options()
        .write(true)
        .open(&file)
        .unwrap()
        .set_len(9 << 20)
        .unwrap();
    assert_eq!(
        client
            .request("fs.read", json!({"path":file}))
            .unwrap_err()
            .message,
        "fs_too_large"
    );
}

#[test]
fn same_request_id_replays() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let file = project(&daemon, &mut client).join("one");
    let args = write_params(&file, "one", "first", None);
    let first = client.call("fs.write", args.clone());
    assert_eq!(client.call("fs.write", args), first);
    assert_eq!(
        client
            .request("fs.write", write_params(&file, "one", "different", None))
            .unwrap_err()
            .message,
        "request_conflict"
    );
    let mut other = daemon.client();
    let second = file.with_file_name("two");
    let created = other.call("fs.write", write_params(&second, "one", "second", None));
    assert_eq!(created["hash"], hash(b"second"));
}

#[test]
fn project_dir_finds_crate_inside_repo() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client).canonicalize().unwrap();
    let crate_dir = project.join("crates/k");
    fs::create_dir_all(crate_dir.join("src")).unwrap();
    fs::write(project.join("Cargo.toml"), "").unwrap();
    fs::write(crate_dir.join("Cargo.toml"), "").unwrap();
    for name in ["src/lib.rs", "src/new.rs"] {
        assert_eq!(
            client.call("fs.project_dir", json!({"path":crate_dir.join(name)})),
            json!({"dir":crate_dir})
        );
    }
    assert_eq!(
        client.call("fs.project_dir", json!({"path":project.join("docs/a.md")})),
        json!({"dir":project})
    );
}

#[test]
fn project_dir_resolves_intermediate_symlinks_with_different_depths() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let root = project(&daemon, &mut client).canonicalize().unwrap();
    let deep = root.join("member/src/deep");
    fs::create_dir_all(&deep).unwrap();
    fs::write(root.join("member/Cargo.toml"), "").unwrap();
    std::os::unix::fs::symlink(&deep, root.join("shortcut")).unwrap();
    assert_eq!(
        client.call(
            "fs.project_dir",
            json!({"path":root.join("shortcut/new.rs")})
        ),
        json!({"dir":root.join("member")})
    );
}

#[test]
fn editor_settings_reads_run_table() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let file = daemon.home.join("config.toml");
    fs::write(&file, "[editor.run.go]\ntest = \"gotestsum {dir}\"\n").unwrap();
    assert_eq!(
        client.call("editor.settings", json!({"lang":"go"})),
        json!({"run_templates":[{"lang":"go","test":"gotestsum {dir}","main":null}]})
    );
    assert_eq!(
        client.call("editor.settings", json!({"lang":"rust"})),
        json!({"run_templates":[]})
    );
    assert_eq!(
        client
            .request("editor.settings", json!({"lang":"cobol"}))
            .unwrap_err()
            .message,
        "invalid_params"
    );
    fs::write(file, "[broken").unwrap();
    assert_eq!(
        client.call("editor.settings", json!({"lang":"go"})),
        json!({"run_templates":[]})
    );
}
