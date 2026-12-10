//! Integration tests for the versioned syntax highlighter.

use std::sync::atomic::{AtomicU64, Ordering};

use krill_editor::EditorError;
use krill_editor::highlight::kind::Kind;
use krill_editor::highlight::{Highlighter, LineSpans, Span};
use krill_editor::text::{Change, Position, Range, apply, position_of};

fn spans_of(h: &Highlighter, first: u32, last: u32) -> Vec<LineSpans> {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    h.spans(SEQ.fetch_add(1, Ordering::Relaxed), first, last)
        .lines
}

fn span(start: u32, end: u32, kind: Kind) -> Span {
    Span { start, end, kind }
}

fn replace(sl: u32, sc: u32, el: u32, ec: u32, text: &str) -> Change {
    Change {
        range: Some(Range {
            start: Position {
                line: sl,
                character: sc,
            },
            end: Position {
                line: el,
                character: ec,
            },
        }),
        text: text.into(),
    }
}

#[test]
fn rust_line_has_expected_kinds() {
    let h = Highlighter::new("rust", r#"fn main() { let s = "hi"; } // 끝"#.into()).unwrap();
    let lines = spans_of(&h, 0, 0);
    let spans = &lines.first().unwrap().spans;
    for want in [
        span(0, 2, Kind::Keyword),
        span(3, 7, Kind::Function),
        span(12, 15, Kind::Keyword),
        span(20, 24, Kind::String),
        span(28, 32, Kind::Comment),
    ] {
        assert!(spans.contains(&want), "{want:?} in {spans:?}");
    }
}

#[test]
fn unknown_lang_is_error_and_unknown_path_is_none() {
    assert!(matches!(
        Highlighter::new("cobol", "x".into()),
        Err(EditorError::UnknownLang(_))
    ));
    assert!(Highlighter::for_path("/a/Makefile", "x".into()).is_none());
}

#[test]
fn for_path_uses_tsx_grammar() {
    let text = "const a = <div/>;";
    let want = span(11, 14, Kind::Type);
    let tsx = Highlighter::for_path("/a/x.tsx", text.into()).unwrap();
    let ts = Highlighter::for_path("/a/x.ts", text.into()).unwrap();
    assert!(spans_of(&tsx, 0, 0).first().unwrap().spans.contains(&want));
    // The TS grammar may recover the name as a type assertion. The JSX delimiter is distinct.
    let self_closing_delimiter = |line: &LineSpans| {
        line.spans
            .iter()
            .any(|span| span.kind == Kind::Punctuation && span.start <= 14 && span.end >= 16)
    };
    assert!(self_closing_delimiter(
        spans_of(&tsx, 0, 0).first().unwrap()
    ));
    assert!(!self_closing_delimiter(
        spans_of(&ts, 0, 0).first().unwrap()
    ));
}

#[test]
fn later_pattern_wins_for_same_node() {
    let python = Highlighter::new("python", "FOO = 1".into()).unwrap();
    let js = Highlighter::new("javascript", "function foo() {}".into()).unwrap();
    assert!(
        spans_of(&python, 0, 0)
            .first()
            .unwrap()
            .spans
            .contains(&span(0, 3, Kind::Constant))
    );
    assert!(
        spans_of(&js, 0, 0)
            .first()
            .unwrap()
            .spans
            .contains(&span(9, 12, Kind::Function))
    );
}

#[test]
fn rust_constructor_wins_over_function_call() {
    let rust = Highlighter::new("rust", "fn f() { Some(x); obj.other(x); }".into()).unwrap();
    let lines = spans_of(&rust, 0, 0);
    let spans = &lines.first().unwrap().spans;
    assert!(spans.contains(&span(9, 13, Kind::Type)), "{spans:?}");
    assert!(spans.contains(&span(22, 27, Kind::Function)), "{spans:?}");
}

#[test]
fn go_function_wins_over_generic_identifier() {
    let go = Highlighter::new("go", "func f() { other() }".into()).unwrap();
    let lines = spans_of(&go, 0, 0);
    let spans = &lines.first().unwrap().spans;
    assert!(spans.contains(&span(5, 6, Kind::Function)), "{spans:?}");
    assert!(spans.contains(&span(11, 16, Kind::Function)), "{spans:?}");
}

#[test]
fn columns_are_utf16_after_emoji_and_korean() {
    let h = Highlighter::new("rust", r#"let s = "😀한"; // c"#.into()).unwrap();
    let lines = spans_of(&h, 0, 0);
    let spans = &lines.first().unwrap().spans;
    assert!(spans.contains(&span(8, 13, Kind::String)));
    assert!(spans.contains(&span(15, 19, Kind::Comment)));
}

#[test]
fn block_comment_covers_middle_line() {
    let h = Highlighter::new("rust", "/* a\n b\n c */\nfn x() {}".into()).unwrap();
    assert_eq!(
        spans_of(&h, 1, 1),
        [LineSpans {
            line: 1,
            spans: vec![span(0, 2, Kind::Comment)]
        }]
    );
}

#[test]
fn crlf_terminators_are_not_highlighted() {
    let h = Highlighter::new("rust", "// a\r\n// b\r\n".into()).unwrap();
    let ends: Vec<_> = spans_of(&h, 0, 2)
        .into_iter()
        .map(|line| line.spans)
        .collect();
    assert_eq!(
        ends,
        [
            vec![span(0, 4, Kind::Comment)],
            vec![span(0, 4, Kind::Comment)],
            vec![]
        ]
    );
}

#[test]
fn cr_then_lf_edit_merges_lines() {
    let h = Highlighter::new("rust", "// a\r// b".into()).unwrap();
    assert_eq!(spans_of(&h, 0, 2).len(), 2);
    h.edit(&[replace(1, 0, 1, 0, "\n")], 1);
    let lines = spans_of(&h, 0, 2);
    assert_eq!(lines.len(), 2);
    assert_eq!(lines.last().unwrap().spans, [span(0, 4, Kind::Comment)]);
    h.edit(&[replace(0, 4, 1, 0, "")], 2);
    assert_eq!(
        spans_of(&h, 0, 2),
        [LineSpans {
            line: 0,
            spans: vec![span(0, 8, Kind::Comment)]
        }]
    );
}

#[test]
fn viewport_bounds_and_cap() {
    let h = Highlighter::new("rust", "a\nb\nc".into()).unwrap();
    assert!(spans_of(&h, 5, 3).is_empty());
    assert_eq!(
        spans_of(&h, 0, 10_000)
            .iter()
            .map(|line| line.line)
            .collect::<Vec<_>>(),
        [0, 1, 2]
    );
    let h = Highlighter::new("rust", "\n".repeat(5_000)).unwrap();
    assert_eq!(spans_of(&h, 0, 4_999).len(), 1_000);
}

#[test]
fn incremental_edits_match_fresh_parse() {
    let mut current = "fn a() { println!(\"한\"); } // 😀\n".repeat(300);
    let h = Highlighter::new("rust", current.clone()).unwrap();
    let _first = spans_of(&h, 0, 999);
    let insertions = [
        "\"",
        "/*",
        "*/",
        "\n",
        "\r",
        "\r\n",
        "한글",
        "😀",
        "fn x() {}",
    ];
    let mut seed = 19_u32;
    for version in 1..=300 {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let start = position_of(&current, seed as usize % current.len());
        let end = position_of(
            &current,
            (seed as usize % current.len()) + usize::try_from(version).unwrap() % 7,
        );
        let change = Change {
            range: Some(Range { start, end }),
            text: insertions[usize::try_from(version).unwrap() % insertions.len()].into(),
        };
        apply(&mut current, std::slice::from_ref(&change)).unwrap();
        h.edit(&[change], version);
        if version % 30 == 0 {
            let fresh = Highlighter::new("rust", current.clone()).unwrap();
            assert_eq!(
                spans_of(&h, 0, 999),
                spans_of(&fresh, 0, 999),
                "version {version}"
            );
        }
    }
}

#[test]
fn multi_change_edit_is_sequential() {
    let h = Highlighter::new("rust", "abc def".into()).unwrap();
    h.edit(&[replace(0, 4, 0, 7, "y"), replace(0, 0, 0, 3, "x")], 1);
    let fresh = Highlighter::new("rust", "x y".into()).unwrap();
    assert_eq!(spans_of(&h, 0, 0), spans_of(&fresh, 0, 0));
}

#[test]
fn superseded_request_returns_empty_lines() {
    let h = Highlighter::new("rust", "fn a() {}".into()).unwrap();
    let newer = h.spans(2, 0, 0);
    let older = h.spans(1, 0, 0);
    assert_eq!((newer.seq, newer.lines.len()), (2, 1));
    assert_eq!((older.seq, older.lines.len()), (1, 0));
}

#[test]
fn stale_version_freezes_until_full_replace() {
    let h = Highlighter::new("rust", "fn a() {}".into()).unwrap();
    assert_eq!(h.spans(1, 0, 0).version, 0);
    let change = replace(0, 3, 0, 4, "bb");
    h.edit(std::slice::from_ref(&change), 1);
    let valid = h.spans(2, 0, 0);
    assert_eq!(valid.version, 1);
    h.edit(std::slice::from_ref(&change), 1);
    h.edit(&[change], 2);
    let frozen = h.spans(3, 0, 0);
    assert_eq!((frozen.version, frozen.lines), (valid.version, valid.lines));
    h.edit(
        &[Change {
            range: None,
            text: "// fresh".into(),
        }],
        3,
    );
    let recovered = h.spans(4, 0, 0);
    assert_eq!(recovered.version, 3);
    assert_eq!(
        recovered.lines.first().unwrap().spans,
        [span(0, 8, Kind::Comment)]
    );
}

#[test]
fn invalid_range_freezes_until_full_replace() {
    let h = Highlighter::new("rust", "fn a() {}".into()).unwrap();
    let before = h.spans(1, 0, 0);
    h.edit(&[replace(0, 4, 0, 3, "b")], 1);
    h.edit(&[replace(0, 3, 0, 4, "b")], 2);
    let frozen = h.spans(2, 0, 0);
    assert_eq!((frozen.version, frozen.lines), (0, before.lines));
    h.edit(
        &[Change {
            range: None,
            text: "fn c() {}".into(),
        }],
        3,
    );
    assert_eq!(h.spans(3, 0, 0).version, 3);
}

#[test]
fn oversized_text_is_plain() {
    for text in ["\n".repeat(50_000), "a".repeat(5 * 1024 * 1024 + 1)] {
        let h = Highlighter::new("rust", text).unwrap();
        assert!(h.is_plain());
        let lines = spans_of(&h, 0, 0);
        assert_eq!(
            lines,
            [LineSpans {
                line: 0,
                spans: vec![]
            }]
        );
    }
}

#[test]
fn many_pending_edits_collapse_to_reset() {
    let h = Highlighter::new("rust", "fn a() {}".into()).unwrap();
    let _first = h.spans(1, 0, 0);
    for version in 1..=2_000 {
        h.edit(&[replace(0, 4, 0, 4, "b")], version);
    }
    let fresh = Highlighter::new("rust", format!("fn a{}() {{}}", "b".repeat(2_000))).unwrap();
    assert_eq!(h.spans(2, 0, 0).lines, fresh.spans(2, 0, 0).lines);
}

#[test]
fn dispose_drops_state() {
    let h = Highlighter::new("rust", "fn a() {}".into()).unwrap();
    let _first = h.spans(1, 0, 0);
    h.dispose();
    h.edit(&[replace(0, 3, 0, 4, "b")], 1);
    let disposed = h.spans(2, 0, 0);
    assert_eq!(disposed.version, 0);
    assert!(disposed.lines.is_empty());
}
