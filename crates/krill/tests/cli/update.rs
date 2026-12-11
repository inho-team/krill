use std::fs::{self, File, FileTimes};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, UNIX_EPOCH};

use serde_json::Value;

use super::fixture::{Fixture, json_result, text};

const TARGET: &str = "universal-apple-darwin";
const APP: &str = "Krill Computer Use.app";

/// A fake release served from `file://` URLs inside the fixture home.
struct Release {
    api: PathBuf,
    bin: PathBuf,
    apps: PathBuf,
    build: String,
}

fn release(f: &Fixture, tag: &str, corrupt_sum: bool) -> Release {
    let root = f.home.join("release");
    let content = root.join("content");
    fs::create_dir_all(content.join(APP)).unwrap();
    let daemon = content.join("krill-daemon");
    fs::write(content.join("krill"), "#!/bin/sh\necho new krill\n").unwrap();
    fs::write(
        &daemon,
        "#!/bin/sh\n# new krill-daemon\nif test -n \"$KRILL_TEST_WRONG_BUILD\"; then\n  state=\"$KRILL_HOME/sessions/$KRILL_SESSION/state.json\"\n  /usr/bin/sed 's/\"next_id\":[0-9][0-9]*/\"next_id\":9999/' \"$state\" > \"$state.candidate\"\n  /bin/cp \"$state.candidate\" \"$state\"\nfi\nexec \"$KRILL_TEST_REAL_DAEMON\" \"$@\" --build-id \"${KRILL_TEST_WRONG_BUILD:-$KRILL_TEST_RELEASE_BUILD}\"\n",
    ).unwrap();
    fs::set_permissions(&daemon, fs::Permissions::from_mode(0o700)).unwrap();
    let timestamp = Duration::from_secs(1_700_000_000);
    File::open(&daemon)
        .unwrap()
        .set_times(FileTimes::new().set_modified(UNIX_EPOCH + timestamp))
        .unwrap();
    let build = format!(
        "{}-{}-{}",
        tag.trim_start_matches('v'),
        daemon.metadata().unwrap().len(),
        timestamp.as_nanos()
    );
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
        build,
    }
}

fn update(f: &Fixture, release: &Release, args: &[&str]) -> std::process::Output {
    update_command(f, release).args(args).output().unwrap()
}

fn update_command(f: &Fixture, release: &Release) -> Command {
    let mut command = f.cli();
    let _command = command
        .env("KRILL_TEST_RELEASE_BUILD", &release.build)
        .env(
            "KRILL_UPDATE_API",
            format!("file://{}", release.api.display()),
        )
        .env("KRILL_UPDATE_DIR", &release.bin)
        .env("KRILL_COMPUTER_APP", release.apps.join(APP))
        .args(["--json", "update"]);
    command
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

#[cfg(target_os = "macos")]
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
    assert_eq!(leftovers(&release.bin), Vec::<String>::new());
    assert!(
        !f.paths.core_sock.exists(),
        "update must not start a daemon"
    );
}

#[cfg(target_os = "macos")]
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

#[cfg(target_os = "macos")]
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
    assert_eq!(leftovers(&release.bin), Vec::<String>::new());
}

#[cfg(target_os = "macos")]
#[test]
fn update_restores_first_binary_after_second_replacement_fails() {
    let f = Fixture::new();
    let release = release(&f, "v99.0.0", false);
    let daemon = release.bin.join("krill-daemon");
    fs::remove_file(&daemon).unwrap();
    fs::create_dir(&daemon).unwrap();

    let output = update(&f, &release, &[]);
    assert!(!output.status.success());
    assert_eq!(
        fs::read_to_string(release.bin.join("krill")).unwrap(),
        "old"
    );
    assert!(daemon.is_dir());
}

#[cfg(target_os = "macos")]
#[test]
fn update_rolls_back_when_daemon_keeps_old_build() {
    let f = Fixture::new();
    let release = release(&f, "v99.0.0", false);
    let _terminal = f.run("sleep 30");
    let old = f.info();
    let source = f.home.join("serve");
    fs::remove_file(release.bin.join("krill-daemon")).unwrap();
    assert!(fs::copy(source, release.bin.join("krill-daemon")).unwrap() > 0);
    let output = update_command(&f, &release)
        .env("KRILL_TEST_WRONG_BUILD", "wrong-build")
        .output()
        .unwrap();
    assert!(!output.status.success());
    assert!(
        f.paths
            .state_file
            .with_extension("json.candidate")
            .is_file()
    );
    assert_eq!(
        fs::read_to_string(release.bin.join("krill")).unwrap(),
        "old"
    );
    let restored = f.info();
    assert_eq!(restored.build_id, old.build_id);
    assert_ne!(restored.pid, old.pid);
    assert_eq!(f.term().label.as_deref(), Some("시험 터미널"));
    let persisted: Value = serde_json::from_slice(&fs::read(&f.paths.state_file).unwrap()).unwrap();
    assert_ne!(persisted["next_id"], 9999);
    assert!(!release.apps.exists() || !release.apps.join(APP).exists());
}

#[cfg(target_os = "macos")]
#[test]
fn update_commits_only_after_candidate_replies_with_expected_build() {
    let f = Fixture::new();
    let release = release(&f, "v99.0.0", false);
    let _terminal = f.run("sleep 30");
    let old = f.info();

    let result: Value = json_result(&text(update(&f, &release, &[])));
    assert_eq!(result["daemon_restarted"], true);
    let candidate = f.info();
    assert_ne!(candidate.pid, old.pid);
    assert_eq!(candidate.build_id, release.build);
    assert_eq!(leftovers(&release.bin), Vec::<String>::new());
}

#[cfg(target_os = "macos")]
#[test]
fn update_recovers_interrupted_replacement_before_fetching() {
    let f = Fixture::new();
    let release = release(&f, "v99.0.0", false);
    let stash = release.bin.join(".update.work").join("binaries");
    fs::create_dir_all(&stash).unwrap();
    for name in ["krill", "krill-daemon"] {
        fs::rename(release.bin.join(name), stash.join(name)).unwrap();
        fs::write(release.bin.join(name), "interrupted install").unwrap();
    }
    let probe = f.home.join("probe");
    let mut candidate = Command::new("/bin/sh")
        .args(["-c", "exec /bin/sleep 1"])
        .spawn()
        .unwrap();
    let pending = candidate.id();
    let waiter = std::thread::spawn(move || candidate.wait().unwrap());
    let record = serde_json::json!({
        "phase": "Applying",
        "session": {"home": f.home, "name": f.paths.root.file_name().unwrap().to_str().unwrap()},
        "previous": null,
        "probe": {"home": probe, "name": "probe"},
        "pending": pending,
        "helper": null,
        "saved_binaries": ["krill", "krill-daemon"],
        "saved_state": [],
    });
    fs::write(release.bin.join(".update.journal"), record.to_string()).unwrap();

    let output = update_command(&f, &release)
        .env(
            "KRILL_UPDATE_API",
            "file:///nonexistent-krill-update-fixture",
        )
        .output()
        .unwrap();
    let candidate_exited = waiter.is_finished();
    assert!(waiter.join().unwrap().success());
    assert!(
        candidate_exited,
        "recovery must wait for the pending launch"
    );
    assert!(!output.status.success());
    for name in ["krill", "krill-daemon"] {
        assert_eq!(fs::read_to_string(release.bin.join(name)).unwrap(), "old");
    }
    assert_eq!(leftovers(&release.bin), Vec::<String>::new());
}

#[test]
fn agent_cli_updates_multiple_agents_in_order() {
    let f = Fixture::new();
    let bin = f.home.join("agents");
    fs::create_dir(&bin).unwrap();
    let install = |name: &str, body: &str| {
        let script = bin.join(name);
        fs::write(&script, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(script, fs::Permissions::from_mode(0o700)).unwrap();
    };
    install(
        "curl",
        r#"case "$*" in *github.com*) echo '{"tag_name":"rust-v0.201.0"}';; *) echo '{"version":"1.1.0"}';; esac"#,
    );
    for (agent, before, after) in [("codex", "0.200.0", "0.201.0"), ("agy", "1.0.0", "1.1.0")] {
        let version = bin.join(format!("{agent}.version"));
        fs::write(&version, before).unwrap();
        install(
            agent,
            &format!(
                r#"case "$1" in --version) cat '{version}';; update) sleep 0.2; echo '{after}' > '{version}';; esac"#,
                version = version.display()
            ),
        );
    }

    let output = f
        .cli()
        .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
        .args(["--json", "agent", "update", "codex", "antigravity"])
        .output()
        .unwrap();
    let result: Value = json_result(&text(output));
    assert_eq!(result["agents"][1]["last_run"]["updated"], true);
    assert_eq!(result["agents"][2]["last_run"]["updated"], true);
}
