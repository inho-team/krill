//! Rust-side tests of the Flutter editor bridge.

use krill_bridge::api::editor::{
    Change, Highlighter, Position, Range, RunTemplate, decode_semantic, lang_of, run_targets,
    semantic_legend,
};

fn position(line: u32, character: u32) -> Position {
    Position { line, character }
}

fn range(line: u32, start: u32, end: u32) -> Range {
    Range {
        start: position(line, start),
        end: position(line, end),
    }
}

#[test]
fn highlighter_round_trip_through_bridge() {
    let highlighter = Highlighter::new("rust".into(), "fn a() {}".into()).unwrap();
    highlighter.edit(
        vec![Change {
            range: Some(range(0, 3, 4)),
            text: "bb".into(),
        }],
        1,
    );
    let got = highlighter.spans(1, 0, 0);
    assert_eq!((got.seq, got.version), (1, 1));
    assert!(
        got.lines[0]
            .spans
            .iter()
            .any(|span| span.start == 3 && span.end == 5 && span.kind == "function")
    );
}

#[test]
fn unknown_lang_is_error_and_unknown_path_is_none() {
    let error = Highlighter::new("cobol".into(), "x".into()).err().unwrap();
    assert_eq!(error.to_string(), "lang:cobol");
    assert!(Highlighter::for_path("/a/Makefile".into(), "x".into()).is_none());
}

#[test]
fn for_path_uses_tsx_grammar() {
    let highlighter = Highlighter::for_path("/a/x.tsx".into(), "const a = <div/>;".into()).unwrap();
    let got = highlighter.spans(1, 0, 0);
    assert!(
        got.lines[0]
            .spans
            .iter()
            .any(|span| span.start == 11 && span.end == 14 && span.kind == "type")
    );
}

#[test]
fn older_seq_gets_empty_lines() {
    let highlighter = Highlighter::new("rust".into(), "fn a() {}".into()).unwrap();
    assert_eq!(highlighter.spans(5, 0, 0).lines.len(), 1);
    let got = highlighter.spans(4, 0, 0);
    assert_eq!(got.seq, 4);
    assert!(got.lines.is_empty());
}

#[test]
fn release_then_spans_is_empty() {
    let highlighter = Highlighter::new("rust".into(), "fn a() {}".into()).unwrap();
    assert_eq!(highlighter.spans(1, 0, 0).lines.len(), 1);
    highlighter.release();
    assert!(highlighter.spans(2, 0, 0).lines.is_empty());
}

#[test]
fn lang_of_returns_contract_ids() {
    assert_eq!(lang_of("/a/b.kt".into()).as_deref(), Some("kotlin"));
    assert_eq!(lang_of("/a/b".into()), None);
}

#[test]
fn run_targets_with_cwd_and_template() {
    let source = "package p\nfunc TestA(t *testing.T) {}\n";
    let run = |templates| {
        run_targets(
            "go".into(),
            "/r/m/pkg/a_test.go".into(),
            "/r".into(),
            "/r/m".into(),
            source.into(),
            templates,
        )
    };
    let defaults = run(vec![]);
    assert_eq!(
        (defaults[0].command.as_str(), defaults[0].cwd.as_str()),
        ("go test -run '^TestA$' ./pkg", "/r/m")
    );
    let custom = run(vec![RunTemplate {
        lang: "go".into(),
        test: Some("gotestsum {dir}".into()),
        main: None,
    }]);
    assert_eq!(custom[0].command, "gotestsum ./pkg");
}

#[test]
fn semantic_legend_and_decode() {
    let capabilities =
        r#"{"semanticTokensProvider":{"legend":{"tokenTypes":["variable"],"tokenModifiers":[]}}}"#;
    let legend = semantic_legend(capabilities.into(), "rust".into()).unwrap();
    let lines = decode_semantic(legend, vec![0, 4, 4, 0, 0]);
    assert_eq!(lines[0].line, 0);
    let span = &lines[0].spans[0];
    assert_eq!(
        (span.start, span.end, span.kind.as_str()),
        (4, 8, "variable")
    );
    assert!(semantic_legend("not json".into(), "rust".into()).is_none());
}

use krill_bridge::api::editor::lsp::{
    Base, Diagnostics, EditStep, PathBase, TextEdit, code_action_params, completion_params,
    parse_completion, parse_semantic_tokens, text_edits_to_changes, workspace_edit_to_steps,
};

#[test]
fn completion_params_through_bridge() {
    use serde_json::{Value, json};

    let wire = completion_params("/r/a b.rs".into(), position(3, 4), Some(".".into()));
    assert_eq!(
        serde_json::from_str::<Value>(&wire).unwrap(),
        json!({"textDocument":{"uri":"file:///r/a%20b.rs"},"position":{"line":3,"character":4},
            "context":{"triggerKind":2,"triggerCharacter":"."}})
    );
}

#[test]
fn parse_completion_from_rpc_response() {
    let completion = parse_completion(r#"{"result":[{"label":"a"}]}"#.into()).unwrap();
    assert_eq!(completion.items.len(), 1);
    assert_eq!(completion.items[0].insert_text, "a");
}

#[test]
fn workspace_edit_to_steps_with_file_ops() {
    let edit = r#"{"documentChanges":[
        {"kind":"create","uri":"file:///n.rs"},
        {"textDocument":{"uri":"file:///n.rs","version":null},"edits":[
            {"range":{"start":{"line":0,"character":0},"end":{"line":0,"character":0}},"newText":"x"}]},
        {"kind":"rename","oldUri":"file:///a.rs","newUri":"file:///b.rs","options":{"overwrite":true}},
        {"kind":"delete","uri":"file:///old","options":{"recursive":true}}
    ]}"#;
    let steps = workspace_edit_to_steps(
        edit.into(),
        vec![PathBase {
            path: "/n.rs".into(),
            base: Base::Hash("hash".into()),
        }],
    )
    .unwrap();
    assert_eq!(
        steps,
        [
            EditStep::Create {
                path: "/n.rs".into(),
                overwrite: false,
                ignore_if_exists: false
            },
            EditStep::Text {
                path: "/n.rs".into(),
                base: Base::Hash("hash".into()),
                changes: vec![Change {
                    range: Some(range(0, 0, 0)),
                    text: "x".into()
                }]
            },
            EditStep::Rename {
                from: "/a.rs".into(),
                to: "/b.rs".into(),
                overwrite: true,
                ignore_if_exists: false
            },
            EditStep::Delete {
                path: "/old".into(),
                recursive: true,
                ignore_if_not_exists: false
            },
        ]
    );
}

#[test]
fn missing_base_error_string() {
    let edit = r#"{"documentChanges":[{"textDocument":{"uri":"file:///n.rs","version":null},"edits":[]}]}"#;
    let error = workspace_edit_to_steps(edit.into(), vec![])
        .unwrap_err()
        .to_string();
    assert_eq!(error, "lsp:missing_base:/n.rs");
}

#[test]
fn overlapping_edits_error_string() {
    let edits = vec![
        TextEdit {
            range: range(0, 1, 4),
            new_text: "a".into(),
        },
        TextEdit {
            range: range(0, 3, 5),
            new_text: "b".into(),
        },
    ];
    assert!(
        text_edits_to_changes(edits)
            .unwrap_err()
            .to_string()
            .starts_with("lsp:overlapping_edits:")
    );
}

#[test]
fn diagnostics_publish_shift_counts() {
    use serde_json::{Value, json};

    let store = Diagnostics::new();
    let params = r#"{"uri":"file:///a.rs","version":1,"diagnostics":[
        {"range":{"start":{"line":2,"character":0},"end":{"line":2,"character":4}},"message":"one","data":{"fixId":3}},
        {"range":{"start":{"line":3,"character":0},"end":{"line":3,"character":4}},"message":"two"}
    ]}"#;
    assert_eq!(
        store.apply_publish(params.into()).unwrap().as_deref(),
        Some("/a.rs")
    );
    assert_eq!(store.for_path("/a.rs".into()).len(), 2);
    assert_eq!(store.counts().errors, 2);
    store.shift(
        "/a.rs".into(),
        vec![Change {
            range: Some(range(0, 0, 0)),
            text: "\n".into(),
        }],
    );
    let shifted = store.for_path("/a.rs".into());
    assert_eq!(
        (shifted[0].range.start.line, shifted[1].range.start.line),
        (3, 4)
    );
    let params = code_action_params("/a.rs".into(), range(3, 1, 2), shifted, vec![]).unwrap();
    let params: Value = serde_json::from_str(&params).unwrap();
    let first = &params["context"]["diagnostics"][0];
    assert_eq!(first["range"]["start"], json!({"line":3,"character":0}));
    assert_eq!(first["range"]["end"], json!({"line":3,"character":4}));
    assert_eq!(first["data"], json!({"fixId":3}));
    let _updated = store
        .apply_publish(r#"{"uri":"file:///a.rs","diagnostics":[]}"#.into())
        .unwrap();
    assert_eq!(store.counts().errors, 0);
    assert!(store.summary().is_empty());
}

#[test]
fn semantic_tokens_delta_through_bridge() {
    let result = parse_semantic_tokens(
        r#"{"result":{"resultId":"second","edits":[{"start":5,"deleteCount":5,"data":[2,0,1,0,0]}]}}"#.into(),
        vec![0,0,1,0,0, 1,0,1,0,0]).unwrap().unwrap();
    assert_eq!(result.result_id.as_deref(), Some("second"));
    assert_eq!(result.data, [0, 0, 1, 0, 0, 2, 0, 1, 0, 0]);
}

#[test]
fn expand_replacement_through_bridge() {
    use krill_bridge::api::editor::expand_replacement;

    assert_eq!(
        expand_replacement(r"(\w+)@(\w+)".into(), true, "a@b".into(), "$2@$1".into()).unwrap(),
        "b@a"
    );
    let error = expand_replacement("(".into(), true, "x".into(), String::new()).unwrap_err();
    assert!(error.to_string().starts_with("search:invalid_pattern:"));
}
