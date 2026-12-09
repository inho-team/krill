use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::Value;

use super::fixture::{Fixture, json_result, text};

const TARGET: &str = "aarch64-apple-darwin";
const APP: &str = "Krill Computer Use.app";

/// A fake release served from `file://` URLs inside the fixture home.
struct Release {
    api: PathBuf,
    bin: PathBuf,
    apps: PathBuf,
}

fn release(f: &Fixture, tag: &str, corrupt_sum: bool) -> Release {
    let root = f.home.join("release");
    let content = root.join("content");
    fs::create_dir_all(content.join(APP)).unwrap();
    for binary in ["krill", "krill-daemon"] {
        fs::write(
            content.join(binary),
            format!("#!/bin/sh\necho new {binary}\n"),
        )
        .unwrap();
    }
    fs::write(content.join(APP).join("marker"), "new").unwrap();
    fs::write(content.join(".computer-use.hash"), "hash-2\n").unwrap();
    let name = format!("krill-{tag}-{TARGET}.tar.gz");
    let archive = root.join(&name);
    assert!(
        Command::new("tar")
            .arg("-czf")
            .arg(&archive)
            .arg("-C")
            .arg(&content)
            .args(["krill", "krill-daemon", APP, ".computer-use.hash"])
            .status()
            .unwrap()
            .success()
    );
    let sum = text(
        Command::new("shasum")
            .args(["-a", "256"])
            .arg(&archive)
            .output()
            .unwrap(),
    );
    let digest = if corrupt_sum {
        "0".repeat(64)
    } else {
        sum.split_whitespace().next().unwrap().to_owned()
    };
    fs::write(root.join("SHA256SUMS"), format!("{digest}  {name}\n")).unwrap();
    let url = |path: &Path| format!("file://{}", path.display());
    let api = root.join("latest.json");
    let body = serde_json::json!({
        "tag_name": tag,
        "assets": [
            {"name": name, "browser_download_url": url(&archive)},
            {"name": "SHA256SUMS", "browser_download_url": url(&root.join("SHA256SUMS"))},
        ],
    });
    fs::write(&api, body.to_string()).unwrap();
    let bin = f.home.join("bin");
    fs::create_dir_all(&bin).unwrap();
    for binary in ["krill", "krill-daemon"] {
        fs::write(bin.join(binary), "old").unwrap();
    }
    Release {
        api,
        bin,
        apps: f.home.join("apps"),
    }
}

fn update(f: &Fixture, release: &Release, args: &[&str]) -> std::process::Output {
    f.cli()
        .env(
            "KRILL_UPDATE_API",
            format!("file://{}", release.api.display()),
        )
        .env("KRILL_UPDATE_DIR", &release.bin)
        .env("KRILL_COMPUTER_APP", release.apps.join(APP))
        .args(["--json", "update"])
        .args(args)
        .output()
        .unwrap()
}

fn leftovers(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with(".update."))
        .collect()
}

#[test]
fn update_check_reports_newer_release() {
    let f = Fixture::new();
    let release = release(&f, "v99.0.0", false);
    let result: Value = json_result(&text(update(&f, &release, &["--check"])));
    assert_eq!(result["latest"], "99.0.0");
    assert_eq!(result["current"], env!("CARGO_PKG_VERSION"));
    assert_eq!(result["update_available"], true);
    assert_eq!(
        fs::read_to_string(release.bin.join("krill")).unwrap(),
        "old"
    );
}

#[test]
fn update_skips_older_release() {
    let f = Fixture::new();
    let release = release(&f, "v0.0.1", false);
    let result: Value = json_result(&text(update(&f, &release, &[])));
    assert_eq!(result["update_available"], false);
    assert_eq!(
        fs::read_to_string(release.bin.join("krill")).unwrap(),
        "old"
    );
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
#[test]
fn update_replaces_binaries_and_changed_helper() {
    let f = Fixture::new();
    let release = release(&f, "v99.0.0", false);
    let result: Value = json_result(&text(update(&f, &release, &[])));
    assert_eq!(result["to"], "99.0.0");
    assert_eq!(result["helper_replaced"], true);
    assert_eq!(result["daemon_restarted"], false);
    for binary in ["krill", "krill-daemon"] {
        let installed = fs::read_to_string(release.bin.join(binary)).unwrap();
        assert!(installed.contains(&format!("new {binary}")), "{installed}");
    }
    let apps = &release.apps;
    assert_eq!(
        fs::read_to_string(apps.join(APP).join("marker")).unwrap(),
        "new"
    );
    assert_eq!(
        fs::read_to_string(apps.join(".computer-use.hash")).unwrap(),
        "hash-2\n"
    );
    assert!(leftovers(&release.bin).is_empty());
    assert!(
        !f.paths.core_sock.exists(),
        "update must not start a daemon"
    );
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
#[test]
fn update_keeps_unchanged_helper() {
    let f = Fixture::new();
    let release = release(&f, "v99.0.0", false);
    fs::create_dir_all(release.apps.join(APP)).unwrap();
    fs::write(release.apps.join(APP).join("marker"), "old").unwrap();
    fs::write(release.apps.join(".computer-use.hash"), "hash-2\n").unwrap();
    let result: Value = json_result(&text(update(&f, &release, &[])));
    assert_eq!(result["helper_replaced"], false);
    let marker = fs::read_to_string(release.apps.join(APP).join("marker")).unwrap();
    assert_eq!(marker, "old");
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
#[test]
fn update_rejects_bad_checksum() {
    let f = Fixture::new();
    let release = release(&f, "v99.0.0", true);
    let output = update(&f, &release, &[]);
    assert!(!output.status.success());
    let error: Value = serde_json::from_slice(&output.stdout).unwrap();
    let message = error["error"]["message"].as_str().unwrap();
    assert!(message.contains("체크섬"), "{message}");
    assert_eq!(
        fs::read_to_string(release.bin.join("krill")).unwrap(),
        "old"
    );
    assert!(!release.apps.exists());
    assert!(leftovers(&release.bin).is_empty());
}
