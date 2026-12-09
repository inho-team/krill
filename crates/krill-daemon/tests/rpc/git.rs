use std::fs;
use std::process::Command;

use krill_protocol::git::{GIT_DIFF, GIT_STATUS};
use serde_json::{Value, json};

use super::Daemon;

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
