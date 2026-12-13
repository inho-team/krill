use std::fs;

use krill_protocol::usage::{LimitWindow, UsageProvider};

use super::{codex_limits, parse_line};

const LINE: &str = r#"{"timestamp":"2026-12-09T11:02:11.102Z","type":"event_msg","payload":{"type":"token_count","info":null,"rate_limits":{"limit_id":"codex","primary":{"used_percent":29.0,"window_minutes":10080,"resets_at":1797214980},"secondary":{"used_percent":4.5,"window_minutes":300,"resets_at":1797000000},"plan_type":"pro"}}}"#;

#[test]
fn token_count_lines_yield_windows_shortest_first() {
    let limits = parse_line(LINE).unwrap();
    assert_eq!(limits.provider, UsageProvider::Codex);
    assert_eq!(limits.plan.as_deref(), Some("pro"));
    assert_eq!(
        limits.windows,
        [
            LimitWindow {
                window_minutes: 300,
                used_percent: 4.5,
                resets_at: Some(1_797_000_000),
            },
            LimitWindow {
                window_minutes: 10080,
                used_percent: 29.0,
                resets_at: Some(1_797_214_980),
            },
        ]
    );
    assert!(parse_line(r#"{"payload":{"rate_limits":{"primary":null}}}"#).is_none());
}

#[test]
fn newest_rollout_with_limits_wins() {
    let root = std::env::temp_dir().join(format!("krill-codex-usage-{}", std::process::id()));
    let day = root.join("2026/12/09");
    fs::create_dir_all(&day).unwrap();
    fs::create_dir_all(root.join("2026/12/08")).unwrap();
    fs::write(root.join("2026/12/08/rollout-a.jsonl"), format!("{LINE}\n")).unwrap();
    let newer = LINE.replace("29.0", "31.0");
    fs::write(
        day.join("rollout-b.jsonl"),
        format!("{newer}\n{{\"type\":\"other\"}}\n"),
    )
    .unwrap();
    // The newest rollout has no limits yet, so the previous one answers.
    fs::write(day.join("rollout-c.jsonl"), "{\"type\":\"session_meta\"}\n").unwrap();
    let limits = codex_limits(&root, None).unwrap().unwrap();
    assert!((limits.windows.last().unwrap().used_percent - 31.0).abs() < f64::EPSILON);
    assert!(limits.observed_ms.is_some());
    fs::remove_dir_all(&root).unwrap();
    assert!(codex_limits(&root, None).unwrap().is_none());
}
