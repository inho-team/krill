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
fn dispose_then_spans_is_empty() {
    let highlighter = Highlighter::new("rust".into(), "fn a() {}".into()).unwrap();
    assert_eq!(highlighter.spans(1, 0, 0).lines.len(), 1);
    highlighter.dispose();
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
