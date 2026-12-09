use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use krill_protocol::errors::SOCKET_PATH_TOO_LONG;
use krill_protocol::socket::validate_path;
use serde_json::Value;

use super::fixture::{Fixture, json};

fn assert_cli_error(output: Output) {
    assert_eq!(output.status.code(), Some(1));
    assert!(output.stderr.is_empty());
    let response: Value = json(&String::from_utf8(output.stdout).unwrap());
    assert_eq!(response.get("ok"), Some(&Value::Bool(false)));
    let error = response.get("error").unwrap();
    assert_eq!(
        error.get("code").and_then(Value::as_str),
        Some(SOCKET_PATH_TOO_LONG)
    );
    assert_message(error.get("message").and_then(Value::as_str).unwrap());
}

fn assert_message(message: &str) {
    let limit = validate_path(Path::new(&"a".repeat(256)))
        .unwrap_err()
        .limit;
    assert!(
        message.contains(&format!("최대 {limit}바이트")),
        "{message}"
    );
    assert!(message.contains("더 짧은 KRILL_HOME"), "{message}");
}

#[test]
fn cli_reports_socket_path_too_long_before_autostart() {
    let f = Fixture::new();
    let home = f.home.join("한".repeat(48));
    assert_cli_error(
        f.cli()
            .env("KRILL_HOME", &home)
            .args(["terminal", "list", "--json"])
            .output()
            .unwrap(),
    );
    assert!(!home.exists());
}

#[test]
fn daemon_reports_socket_path_too_long_before_bind() {
    let f = Fixture::new();
    let home = f.home.join("x".repeat(200));
    let daemon = PathBuf::from(env!("CARGO_BIN_EXE_krill")).with_file_name("krill-daemon");
    for args in [
        vec!["serve"],
        vec!["hold", "--socket", home.to_str().unwrap()],
    ] {
        let output = Command::new(&daemon)
            .env("KRILL_HOME", &home)
            .env("KRILL_SESSION", "test")
            .args(args)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1));
        let message = String::from_utf8(output.stderr).unwrap();
        assert!(message.starts_with(&format!("krill-daemon: {SOCKET_PATH_TOO_LONG}:")));
        assert_message(&message);
    }
    assert!(!home.exists());
}

#[test]
fn terminal_create_reports_long_holder_socket_after_core_connect() {
    let f = Fixture::with_session(Some("s".repeat(57)));
    assert!(validate_path(&f.paths.core_sock).is_ok());
    assert_cli_error(
        f.cli()
            .args(["terminal", "create", "--json", "--", "/bin/sh"])
            .output()
            .unwrap(),
    );
    assert!(f.paths.core_sock.exists());
}
