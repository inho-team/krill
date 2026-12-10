use serde_json::{Value, json};

use crate::text::{Change, Position, Range};

use super::{DiagnosticCounts, Diagnostics, PathSummary, Severity};

const PATH: &str = "/r/a.rs";

fn position(line: u32, character: u32) -> Position {
    Position { line, character }
}

fn diagnostic(line: u32, severity: Option<u32>) -> Value {
    let mut value = json!({
        "range":{"start":position(line, 2), "end":position(line, 5)},
        "message":format!("problem {line}"), "source":"rust-analyzer", "code":17, "tags":[1,2]
    });
    if let Some(severity) = severity {
        value["severity"] = json!(severity);
    }
    value
}

fn publish(
    store: &mut Diagnostics,
    path: &str,
    version: Option<i64>,
    items: &[Value],
) -> Option<String> {
    let uri = krill_protocol::uri::file_uri(path);
    store
        .apply_publish(&json!({"uri":uri,"version":version,"diagnostics":items}).to_string())
        .unwrap()
}

fn change(start: Position, end: Position, text: &str) -> Change {
    Change {
        range: Some(Range { start, end }),
        text: text.into(),
    }
}

#[test]
fn publish_replaces_and_empty_removes() {
    let mut store = Diagnostics::new();
    assert_eq!(
        publish(&mut store, PATH, Some(1), &[diagnostic(1, Some(1))]).as_deref(),
        Some(PATH)
    );
    assert_eq!(store.for_path(PATH)[0].range.start.line, 1);
    let _changed = publish(&mut store, PATH, Some(2), &[diagnostic(2, Some(2))]);
    assert_eq!(store.for_path(PATH)[0].range.start.line, 2);
    assert_eq!(
        publish(&mut store, PATH, Some(3), &[]).as_deref(),
        Some(PATH)
    );
    assert!(store.for_path(PATH).is_empty());
}

#[test]
fn missing_severity_is_error() {
    let mut store = Diagnostics::new();
    let _changed = publish(&mut store, PATH, None, &[diagnostic(0, None)]);
    let diagnostic = store.for_path(PATH).pop().unwrap();
    assert_eq!(diagnostic.severity, Severity::Error);
    assert_eq!(diagnostic.source.as_deref(), Some("rust-analyzer"));
    assert_eq!(diagnostic.code.as_deref(), Some("17"));
    assert_eq!(diagnostic.tags, ["unnecessary", "deprecated"]);
}

#[test]
fn older_version_ignored_same_version_accepted() {
    let mut store = Diagnostics::new();
    let _changed = publish(&mut store, PATH, Some(7), &[diagnostic(7, None)]);
    assert_eq!(publish(&mut store, PATH, Some(6), &[]), None);
    assert_eq!(store.for_path(PATH)[0].range.start.line, 7);
    assert_eq!(
        publish(&mut store, PATH, Some(7), &[diagnostic(2, None)]).as_deref(),
        Some(PATH)
    );
    assert_eq!(store.for_path(PATH)[0].range.start.line, 2);
}

#[test]
fn per_file_cap_keeps_most_severe() {
    let mut store = Diagnostics::new();
    let items: Vec<_> = (0..1_001)
        .map(|line| diagnostic(line, Some(4)))
        .chain([diagnostic(2_000, Some(1))])
        .collect();
    let _changed = publish(&mut store, PATH, None, &items);
    let got = store.for_path(PATH);
    assert_eq!(got.len(), 1_000);
    assert_eq!(got.last().unwrap().severity, Severity::Error);
    assert_eq!(got[998].range.start.line, 998);
}

#[test]
fn file_cap_evicts_least_recent() {
    let mut store = Diagnostics::new();
    let items = [diagnostic(0, None)];
    for i in 0..2_000 {
        let _changed = publish(&mut store, &format!("/r/{i}.rs"), None, &items);
    }
    let _changed = publish(&mut store, "/r/0.rs", None, &items);
    let _changed = publish(&mut store, "/r/new.rs", None, &items);
    assert_eq!(store.summary().len(), 2_000);
    assert_eq!(store.for_path("/r/0.rs").len(), 1);
    assert!(store.for_path("/r/1.rs").is_empty());
}

#[test]
fn total_cap_evicts_least_recent_and_tracks_removals() {
    let mut store = Diagnostics::new();
    let items: Vec<_> = (0..1_000).map(|line| diagnostic(line, None)).collect();
    for i in 0..20 {
        let _changed = publish(&mut store, &format!("/r/{i}.rs"), None, &items);
    }
    let _changed = publish(&mut store, "/r/0.rs", None, &items);
    assert_eq!(store.counts().errors, 20_000);
    let _changed = publish(&mut store, "/r/20.rs", None, &items);
    assert_eq!(store.counts().errors, 20_000);
    assert_eq!(store.for_path("/r/0.rs").len(), 1_000);
    assert!(store.for_path("/r/1.rs").is_empty());

    store.shift("/r/2.rs", &[change(position(0, 0), position(1_000, 0), "")]);
    store.remove("/r/3.rs");
    let _changed = publish(&mut store, "/r/21.rs", None, &items);
    let _changed = publish(&mut store, "/r/22.rs", None, &items);
    assert_eq!(store.counts().errors, 20_000);
    assert_eq!(store.for_path("/r/4.rs").len(), 1_000);
    store.clear();
    let _changed = publish(&mut store, PATH, None, &items);
    assert_eq!(store.counts().errors, 1_000);
}

#[test]
fn oversized_diagnostic_fields_keep_utf8_and_valid_json() {
    let mut store = Diagnostics::new();
    let message = "한😀\"\n\u{0001}".repeat(800);
    let mut entry = diagnostic(0, None);
    entry["message"] = json!(&message);
    entry["data"] = json!("x".repeat(8_192));
    let _changed = publish(&mut store, PATH, None, &[entry]);
    let retained = store.for_path(PATH).pop().unwrap();
    assert!(retained.message.len() <= 4_096);
    assert!(retained.message.len() >= 4_093);
    assert!(message.starts_with(&retained.message));
    assert!(retained.raw_json.len() <= 4_096);
    let raw = serde_json::from_str::<Value>(&retained.raw_json).unwrap();
    assert_eq!(raw["range"], json!(retained.range));
    let wire_message = raw["message"].as_str().unwrap();
    assert!(!wire_message.is_empty() && message.starts_with(wire_message));
    assert_eq!(raw["code"], 17);
}

#[test]
fn pull_unchanged_keeps_previous() {
    let mut store = Diagnostics::new();
    let full =
        json!({"result":{"kind":"full","resultId":"first","items":[diagnostic(0, Some(1))]}});
    assert!(store.apply_pull(PATH, &full.to_string()).unwrap());
    assert_eq!(store.result_id(PATH).as_deref(), Some("first"));
    assert!(
        !store
            .apply_pull(
                PATH,
                r#"{"result":{"kind":"unchanged","resultId":"first"}}"#
            )
            .unwrap()
    );
    assert_eq!(store.for_path(PATH).len(), 1);
}

#[test]
fn counts_and_summary() {
    let mut store = Diagnostics::new();
    let _changed = publish(
        &mut store,
        "/z.rs",
        None,
        &[diagnostic(0, Some(2)), diagnostic(1, Some(4))],
    );
    let _changed = publish(
        &mut store,
        "/a.rs",
        None,
        &[diagnostic(0, Some(1)), diagnostic(1, Some(3))],
    );
    assert_eq!(
        store.counts(),
        DiagnosticCounts {
            errors: 1,
            warnings: 1,
            information: 1,
            hints: 1
        }
    );
    assert_eq!(
        store.summary(),
        [
            PathSummary {
                path: "/a.rs".into(),
                errors: 1,
                warnings: 0
            },
            PathSummary {
                path: "/z.rs".into(),
                errors: 0,
                warnings: 1
            }
        ]
    );
    store.remove("/z.rs");
    assert_eq!(store.counts().warnings, 0);
    store.clear();
    assert!(store.summary().is_empty());
}

#[test]
fn non_file_uri_ignored() {
    let mut store = Diagnostics::new();
    assert_eq!(
        store
            .apply_publish(
                &json!({"uri":"https://example.test/a","diagnostics":[diagnostic(0, None)]})
                    .to_string()
            )
            .unwrap(),
        None
    );
}

#[test]
fn shift_moves_and_drops_diagnostics() {
    let mut store = Diagnostics::new();
    let _changed = publish(
        &mut store,
        PATH,
        None,
        &[
            diagnostic(0, None),
            diagnostic(2, None),
            diagnostic(3, None),
        ],
    );
    store.shift(PATH, &[change(position(1, 0), position(1, 0), "a\nb")]);
    assert_eq!(
        store
            .for_path(PATH)
            .iter()
            .map(|item| item.range.start.line)
            .collect::<Vec<_>>(),
        [0, 3, 4]
    );
    store.shift(
        PATH,
        &[
            change(position(3, 1), position(3, 4), ""),
            change(position(4, 2), position(4, 2), "😀한"),
        ],
    );
    let got = store.for_path(PATH);
    assert_eq!(got.len(), 2);
    assert_eq!(
        got[1].range,
        Range {
            start: position(4, 5),
            end: position(4, 8)
        }
    );
}

#[test]
fn shift_1000_diagnostics_keeps_original_payloads() {
    let mut store = Diagnostics::new();
    let items: Vec<_> = (1..=1_000)
        .map(|line| {
            let mut entry = diagnostic(line, None);
            entry["data"] = json!({"context":"x".repeat(2_048),"id":line});
            entry
        })
        .collect();
    let _changed = publish(&mut store, PATH, None, &items);
    let before = store.for_path(PATH);
    let edits = [change(position(0, 0), position(0, 0), "\n")];
    let started = std::time::Instant::now();
    store.shift(PATH, &edits);
    eprintln!("Shifted 1,000 diagnostics in {:?}", started.elapsed());
    let after = store.for_path(PATH);
    assert_eq!(after.len(), 1_000);
    for (old, new) in before.iter().zip(&after) {
        assert_eq!(new.range.start.line, old.range.start.line + 1);
        assert_eq!(new.raw_json, old.raw_json);
    }
}

#[test]
fn shift_full_replace_clears_path() {
    let mut store = Diagnostics::new();
    let _changed = publish(&mut store, PATH, None, &[diagnostic(0, None)]);
    store.shift(
        PATH,
        &[Change {
            range: None,
            text: "reset".into(),
        }],
    );
    assert!(store.for_path(PATH).is_empty());
}

#[test]
fn shift_is_sequential() {
    let mut batched = Diagnostics::new();
    let mut individual = Diagnostics::new();
    for store in [&mut batched, &mut individual] {
        let _changed = publish(store, PATH, None, &[diagnostic(1, None)]);
    }
    let edits = [
        change(position(0, 0), position(0, 0), "a\r\nb"),
        change(position(2, 0), position(2, 0), "x"),
    ];
    batched.shift(PATH, &edits);
    for edit in &edits {
        individual.shift(PATH, std::slice::from_ref(edit));
    }
    assert_eq!(batched.for_path(PATH), individual.for_path(PATH));
}
