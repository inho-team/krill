use std::ffi::OsString;
use std::path::Path;

use krill_protocol::errors;
use serde_json::json;

use super::{command_error, command_tokens, isolated_environment, parse_batch};

#[test]
fn browser_token_mapping_preserves_values() {
    for (name, args, expected) in [
        ("goto", vec!["data:,one two"], vec!["open", "data:,one two"]),
        ("tab", vec!["switch", "t2"], vec!["tab", "t2"]),
        (
            "fill",
            vec!["@e1", "--", "--session"],
            vec!["fill", "@e1", "--", "--session"],
        ),
        (
            "exec",
            vec!["get", "text", "@e1"],
            vec!["get", "text", "@e1"],
        ),
    ] {
        assert_eq!(
            command_tokens(name, args.into_iter().map(str::to_owned).collect()),
            expected
        );
    }
}

#[test]
fn browser_environment_isolated() {
    let inherited = [
        ("PATH", "/tools"),
        ("AGENT_BROWSER_PROFILE", "personal"),
        ("AGENT_BROWSER_SOCKET_DIR", "/foreign"),
        ("agent_browser_config", "/foreign/config.json"),
    ]
    .map(|(key, value)| (OsString::from(key), OsString::from(value)));
    let env = isolated_environment(
        inherited,
        Path::new("/krill/config.json"),
        Path::new("/krill/sockets"),
    );
    assert_eq!(
        env,
        [
            ("PATH", "/tools"),
            ("AGENT_BROWSER_IDLE_TIMEOUT_MS", "600000"),
            ("AGENT_BROWSER_NO_VERSION_CHECK", "1"),
            ("AGENT_BROWSER_NO_AUTO_DIALOG", "1"),
            ("AGENT_BROWSER_CONFIG", "/krill/config.json"),
            ("AGENT_BROWSER_SOCKET_DIR", "/krill/sockets"),
        ]
        .map(|(key, value)| (OsString::from(key), OsString::from(value)))
    );
}

#[test]
fn browser_driver_errors_are_classified_and_bounded() {
    assert_eq!(
        command_error("Could not locate element with role=button").message,
        errors::BROWSER_STALE_REF
    );
    assert_eq!(
        command_error("A dialog is open").message,
        errors::BROWSER_DIALOG_OPEN
    );
    assert_eq!(
        command_error("No pending dialog").message,
        errors::BROWSER_ERROR
    );
    let error = command_error(&"한".repeat(550));
    assert_eq!(
        error.data.unwrap().get("message"),
        Some(&json!("한".repeat(500)))
    );
}

#[test]
fn browser_batch_ignores_lifecycle_and_echoed_commands() {
    let stdout = br#"[{"success":true,"command":["fill","secret"],"result":{"snapshot":"ok","lifecycle":{"pid":1}}}]"#;
    assert_eq!(
        parse_batch(stdout, b"").unwrap(),
        [json!({"snapshot": "ok"})]
    );
    let failure = br#"[{"success":false,"error":"Stale ref for role=button"}]"#;
    assert_eq!(
        parse_batch(failure, b"noise").unwrap_err().message,
        errors::BROWSER_STALE_REF
    );
}
