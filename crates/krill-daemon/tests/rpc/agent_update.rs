use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

use super::{Client, Daemon, channel_id, json};

fn script(dir: &Path, name: &str, body: &str) {
    let path = dir.join(name);
    fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
}

fn wait_done(client: &mut Client, events: u32, agent: &str) {
    loop {
        let event = client.event(events);
        if event == json!({"type": "agent_update", "agent": agent, "running": false}) {
            return;
        }
    }
}

#[test]
fn check_and_run_report_versions_and_failures() {
    let mut daemon = Daemon::stopped();
    let bin = daemon.home.join("bin");
    fs::create_dir(&bin).unwrap();
    script(
        &bin,
        "curl",
        r#"case "$*" in *github.com*) echo '{"tag_name":"rust-v0.201.0"}';; *) echo '{"version":"1.1.0"}';; esac"#,
    );
    daemon.start_configured("rpc-test", |command, _| {
        let _command = command.env("PATH", format!("{}:/usr/bin:/bin", bin.display()));
    });
    let mut client = daemon.client();
    let version = bin.join("codex-version");
    fs::write(&version, "codex-cli 0.200.0\n").unwrap();
    script(
        &bin,
        "codex",
        &format!(
            "case \"$1\" in --version) cat '{v}';; update) echo updating; echo 'codex-cli 0.201.0' > '{v}';; esac",
            v = version.display()
        ),
    );
    script(
        &bin,
        "agy",
        "case \"$1\" in --version) echo 1.0.0;; update) echo 'network down' >&2; exit 4;; esac",
    );
    // The fake CLIs use `cat`, so the system directories stay on the path.
    let path = json!(format!("{}:/usr/bin:/bin", bin.display()));

    let checked = client.call("agents.update.check", json!({"path": path}));
    let agents = checked["agents"].as_array().unwrap();
    assert_eq!(agents[0]["agent"], "claude");
    assert!(agents[0].get("binary").is_none());
    assert_eq!(agents[1]["installed"], "0.200.0");
    assert_eq!(
        agents[1]["plan"],
        json!({"kind": "run", "args": ["update"]})
    );
    assert_eq!(agents[1]["latest"], "0.201.0");
    assert_eq!(agents[2]["installed"], "1.0.0");

    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let started = client.call("agents.update.run", json!({"agent": "codex", "path": path}));
    assert_eq!(started["running"], true);
    wait_done(&mut client, events, "codex");
    let _started = client.call(
        "agents.update.run",
        json!({"agent": "antigravity", "path": path}),
    );
    wait_done(&mut client, events, "antigravity");

    let finished = client.call("agents.update.check", json!({"path": path}));
    let codex = &finished["agents"][1];
    assert_eq!(codex["installed"], "0.201.0");
    assert_eq!(codex["running"], false);
    let run = &codex["last_run"];
    assert_eq!(
        (
            run["before"].clone(),
            run["after"].clone(),
            run["updated"].clone()
        ),
        (json!("0.200.0"), json!("0.201.0"), json!(true))
    );
    assert_eq!(run["output"], "updating\n");
    let agy = &finished["agents"][2]["last_run"];
    assert_eq!(
        (agy["updated"].clone(), agy["exit_code"].clone()),
        (json!(false), json!(4))
    );
    assert_eq!(agy["output"], "network down\n");

    let missing = client
        .request(
            "agents.update.run",
            json!({"agent": "claude", "path": path}),
        )
        .unwrap_err();
    assert_eq!(
        (missing.code, missing.message.as_str()),
        (-32003, "not_installed")
    );
}

#[test]
fn update_re_resolves_path_and_rejects_intermediate_version() {
    let mut daemon = Daemon::stopped();
    let bin = daemon.home.join("bin");
    let old = daemon.home.join("old");
    fs::create_dir(&bin).unwrap();
    fs::create_dir(&old).unwrap();
    script(&bin, "curl", r#"echo '{"tag_name":"rust-v0.205.0"}'"#);
    script(
        &old,
        "codex",
        &format!(
            r#"case "$1" in --version) echo 0.200.0;; update) printf '#!/bin/sh\necho 0.201.0\n' > '{new}'; chmod +x '{new}';; esac"#,
            new = bin.join("codex").display()
        ),
    );
    daemon.start_configured("rpc-test", |command, _| {
        let _command = command.env("PATH", format!("{}:/usr/bin:/bin", bin.display()));
    });
    let mut client = daemon.client();
    let path = json!(format!("{}:{}:/usr/bin:/bin", bin.display(), old.display()));
    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let _started = client.call("agents.update.run", json!({"agent": "codex", "path": path}));
    wait_done(&mut client, events, "codex");

    let finished = client.call("agents.update.check", json!({"path": path}));
    let codex = &finished["agents"][1];
    assert_eq!(codex["latest"], "0.205.0");
    assert_eq!(codex["last_run"]["after"], "0.201.0");
    assert_eq!(codex["last_run"]["updated"], false);
    assert_eq!(codex["last_run"]["target"], "0.205.0");
    assert_eq!(
        codex["last_run"]["verification_error"],
        "expected version 0.205.0, found 0.201.0 on PATH"
    );
}

#[test]
fn version_probe_does_not_run_during_install() {
    use std::thread;
    use std::time::{Duration, Instant};

    let mut daemon = Daemon::stopped();
    let bin = daemon.home.join("bin");
    fs::create_dir(&bin).unwrap();
    let installing = bin.join("installing");
    let overlap = bin.join("overlap");
    script(
        &bin,
        "agy",
        &format!(
            r#"case "$1" in --version) [ ! -f '{installing}' ] || touch '{overlap}'; echo 1.0.0;; update) touch '{installing}'; sleep 1; rm '{installing}';; esac"#,
            installing = installing.display(),
            overlap = overlap.display()
        ),
    );
    daemon.start_configured("rpc-test", |command, _| {
        let _command = command.env("KRILL_AGENT_UPDATE_OFFLINE", "1");
    });
    let mut client = daemon.client();
    let path = json!(format!("{}:/usr/bin:/bin", bin.display()));
    let _started = client.call(
        "agents.update.run",
        json!({"agent": "antigravity", "path": path}),
    );
    let deadline = Instant::now() + Duration::from_secs(5);
    while !installing.exists() {
        assert!(Instant::now() < deadline);
        thread::sleep(Duration::from_millis(10));
    }

    let _checked = client.call("agents.update.check", json!({"path": path}));
    assert!(!overlap.exists());
}
