use std::env;

use krill_protocol::browser::{BROWSER_CLOSE, BROWSER_EXEC};
use krill_protocol::errors;

use super::{Daemon, PermissionsExt, fs, json};

const SCRIPT: &str = r#"#!/bin/sh
case "$1" in
  --version) printf 'agent-browser %s\n' "$FAKE_BROWSER_VERSION"; exit 0 ;;
  session)
    if [ -f "$KRILL_HOME/orphans" ]; then
      printf '%s\n' '{"success":true,"data":{"sessions":["krill-t-1","krill-t-999","krill-t-0999","other"]}}'
    else
      printf '%s\n' '{"success":true,"data":{"sessions":[]}}'
    fi
    exit 0 ;;
esac
if [ "$3" = close ]; then
  printf '%s\n' "$2" >> "$KRILL_HOME/closed"
  printf '%s\n' '{"success":true,"data":{}}'
  exit 0
fi
[ "$3" = --profile ] && [ "$5" = batch ] && [ "$6" = --json ] && [ "$#" = 6 ] || exit 2
[ "$AGENT_BROWSER_IDLE_TIMEOUT_MS" = 600000 ] && [ "$AGENT_BROWSER_NO_VERSION_CHECK" = 1 ] || exit 3
[ -z "$AGENT_BROWSER_PROFILE" ] && [ "$(cat "$AGENT_BROWSER_CONFIG")" = '{}' ] || exit 4
input="$(cat)"
case "$input" in
  *timeout*) exec sleep 5 ;;
  *stale*) printf '%s\n' '[{"success":false,"error":"Unknown ref @e1"}]'; exit 1 ;;
  *'["open","--session"]'*) printf '%s\n' '[{"success":true,"result":{"lifecycle":{},"ok":true}}]'; exit 1 ;;
esac
printf '%s\n' '[{"success":true,"result":{}}]'
"#;

fn fake(version: &str) -> Daemon {
    let mut daemon = Daemon::stopped();
    let executable = daemon.home.join("agent-browser");
    fs::write(&executable, SCRIPT).unwrap();
    fs::set_permissions(&executable, fs::Permissions::from_mode(0o700)).unwrap();
    daemon.start_configured("browser-fake", |command, home| {
        let _command = command
            .env("HOME", home)
            .env("KRILL_AGENT_BROWSER", &executable)
            .env("FAKE_BROWSER_VERSION", version)
            .env("AGENT_BROWSER_PROFILE", "/user-profile");
    });
    daemon
}

#[test]
fn browser_rejects_incompatible_version() {
    let mut daemon = fake("0.44.0");
    let mut client = daemon.client();
    let terminal = daemon.run(&mut client, "true");
    let error = client
        .request(
            BROWSER_EXEC,
            json!({ "terminal": terminal, "commands": [["snapshot"]] }),
        )
        .unwrap_err();
    assert_eq!(error.message, errors::BROWSER_UNAVAILABLE);
    assert!(error.data.unwrap().pointer("/next").is_some());
}

#[test]
fn browser_closes_after_three_consecutive_timeouts() {
    let mut daemon = fake("0.43.99");
    let mut client = daemon.client();
    let terminal = daemon.run(&mut client, "true");
    let timeout = json!({"terminal": terminal, "commands": [["timeout"]], "timeout_ms": 50});
    let error = client.request(BROWSER_EXEC, timeout.clone()).unwrap_err();
    assert_eq!(error.message, errors::TIMEOUT);

    let result = client.call(
        BROWSER_EXEC,
        json!({"terminal": terminal, "commands": [["goto", "--session"]]}),
    );
    assert_eq!(result, json!({"results": [{"ok": true}]}));

    for attempt in 1..=3 {
        let error = client.request(BROWSER_EXEC, timeout.clone()).unwrap_err();
        assert_eq!(error.message, errors::TIMEOUT);
        assert_eq!(daemon.home.join("closed").exists(), attempt == 3);
    }
    assert_eq!(
        fs::read_to_string(daemon.home.join("closed")).unwrap(),
        format!("krill-t-{terminal}\n")
    );
}

#[test]
fn browser_classifies_stdout_on_unsuccessful_exit() {
    let mut daemon = fake("0.43.0");
    let mut client = daemon.client();
    let terminal = daemon.run(&mut client, "true");
    let error = client
        .request(
            BROWSER_EXEC,
            json!({"terminal": terminal, "commands": [["stale"]]}),
        )
        .unwrap_err();
    assert_eq!(error.message, errors::BROWSER_STALE_REF);
}

#[test]
fn orphan_sessions_closed_on_start() {
    let mut daemon = fake("0.43.0");
    let mut client = daemon.client();
    assert_eq!(daemon.run(&mut client, "true"), json!(1));
    assert_eq!(
        client.call(
            BROWSER_EXEC,
            json!({"terminal": 1, "commands": [["snapshot"]]})
        ),
        json!({"results": [{}]})
    );
    let _stopped = client.call("daemon.stop", json!({}));
    daemon.wait();
    assert!(!daemon.home.join("closed").exists());

    fs::write(daemon.home.join("orphans"), "").unwrap();
    let executable = daemon.home.join("agent-browser");
    daemon.start_configured("browser-restart", |command, home| {
        let _command = command
            .env("HOME", home)
            .env("KRILL_AGENT_BROWSER", executable);
    });
    let mut client = daemon.client();
    assert_eq!(
        fs::read_to_string(daemon.home.join("closed")).unwrap(),
        "krill-t-999\n"
    );
    // An exited record still owns its browser until it is removed.
    super::wait_for(|| {
        client.call("ls", json!({})).pointer("/terms/0/state") == Some(&json!("exited"))
    });
    let _removed = client.call("rm", json!({"id": 1}));
    assert_eq!(
        fs::read_to_string(daemon.home.join("closed")).unwrap(),
        "krill-t-999\nkrill-t-1\n"
    );
}

#[test]
fn real_browser_opens_data_url_and_clicks() {
    if env::var("KRILL_TEST_BROWSER").as_deref() != Ok("1") {
        return;
    }
    let mut daemon = Daemon::stopped();
    daemon.start_configured("browser-real", |command, home| {
        let _command = command.env("HOME", home);
    });
    let mut client = daemon.client();
    let terminal = daemon.run(&mut client, "true");
    let screenshot = daemon.home.join("screenshot.png");
    let result = client.request(BROWSER_EXEC, json!({
        "terminal": terminal,
        "commands": [
            ["goto", "data:text/html,<title>Krill</title><button onclick=\"this.textContent='Clicked'\">Start</button>"],
            ["snapshot", "-i"],
            ["click", "@e1"],
            ["snapshot", "-i"],
            ["screenshot", screenshot, "--full", "--annotate"]
        ]
    }));
    let closed = client.request(BROWSER_CLOSE, json!({ "terminal": terminal }));
    let _closed = closed.unwrap();
    let result = result.unwrap();
    assert!(fs::read(&screenshot).unwrap().starts_with(b"\x89PNG"));
    assert!(result.pointer("/results/4/path").is_some());
    assert!(
        result
            .pointer("/results/1/snapshot")
            .and_then(serde_json::Value::as_str)
            .unwrap()
            .contains("Start")
    );
    assert!(
        result
            .pointer("/results/3/snapshot")
            .and_then(serde_json::Value::as_str)
            .unwrap()
            .contains("Clicked")
    );
}

#[test]
fn fallback_profiles_are_isolated_between_daemon_sessions() {
    let mut daemon = fake("0.43.0");
    let first_session = daemon.session.clone();
    let mut client = daemon.client();
    let first = daemon.run(&mut client, "true");
    let _result = client.call(
        BROWSER_EXEC,
        json!({"terminal": first, "commands": [["snapshot"]]}),
    );
    let _stopped = client.call("daemon.stop", json!({}));
    daemon.wait();

    daemon.session = "second".into();
    daemon.paths = krill_protocol::paths::SessionPaths::at(daemon.home.clone(), &daemon.session);
    let executable = daemon.home.join("agent-browser");
    daemon.start_configured("browser-second", |command, _| {
        let _command = command
            .env("KRILL_AGENT_BROWSER", executable)
            .env("FAKE_BROWSER_VERSION", "0.43.0");
    });
    let mut client = daemon.client();
    let second = daemon.run(&mut client, "true");
    assert_eq!(first, second);
    let _result = client.call(
        BROWSER_EXEC,
        json!({"terminal": second, "commands": [["snapshot"]]}),
    );

    let profiles = daemon.home.join("browser/profiles");
    for session in [&first_session, &daemon.session] {
        assert!(
            profiles
                .join(session)
                .join(format!("term-{first}"))
                .is_dir()
        );
    }
}
