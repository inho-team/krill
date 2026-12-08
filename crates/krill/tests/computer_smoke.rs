//! Opt-in smoke test for an installed, signed macOS helper.
//!
//! Open a disposable `TextEdit` document and focus its text area before running.
//! Set `KRILL_TEST_COMPUTER=1` and set `KRILL_TEST_COMPUTER_WINDOW_ID` to the
//! document's window ID from `krill computer list-windows --app com.apple.TextEdit`.

#![cfg(target_os = "macos")]

use std::path::Path;
use std::process::Command;
use std::{env, io};

use serde_json::Value;

#[test]
fn signed_helper_types_into_textedit() -> io::Result<()> {
    if env::var("KRILL_TEST_COMPUTER").as_deref() != Ok("1") {
        return Ok(());
    }
    let window = env::var("KRILL_TEST_COMPUTER_WINDOW_ID").map_err(|_| {
        io::Error::other("set KRILL_TEST_COMPUTER_WINDOW_ID to the disposable window ID")
    })?;
    let cli = env::home_dir()
        .ok_or_else(|| io::Error::other("home directory unavailable"))?
        .join(".krill/bin/krill");
    let marker = format!("Krill smoke {}", std::process::id());
    let _before = computer(&cli, "get-app-state", &window, &[])?;
    let _action = computer(&cli, "type-text", &window, &[&marker])?;
    let after = computer(&cli, "get-app-state", &window, &[])?;
    assert!(
        after
            .pointer("/result/snapshot/treeText")
            .and_then(Value::as_str)
            .is_some_and(|tree| tree.contains(&marker)),
        "the typed marker must appear in the TextEdit snapshot"
    );
    Ok(())
}

fn computer(cli: &Path, method: &str, window: &str, extra: &[&str]) -> io::Result<Value> {
    let output = Command::new(cli)
        .env_remove("KRILL_DAEMON_EXE")
        .args([
            "computer",
            method,
            "--app",
            "com.apple.TextEdit",
            "--window-id",
            window,
            "--no-screenshot",
            "--json",
        ])
        .args(extra)
        .output()?;
    if !output.status.success() {
        return Err(io::Error::other(format!("{method} failed")));
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}
