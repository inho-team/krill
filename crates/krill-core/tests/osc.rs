//! Integration tests for OSC 7501 status reports.

use krill_core::status::osc::{Scanner, parse_body};
use krill_core::status::{BlockedKind, Report, ReportedState};

#[test]
fn parses_bel_and_st_terminators() {
    let mut scanner = Scanner::new();
    let reports = scanner.feed(b"output\x1b]7501;state=working\x07 text\x1b]7501;state=done\x1b\\");
    let states: Vec<_> = reports.into_iter().map(|report| report.state).collect();
    assert_eq!(states, [ReportedState::Working, ReportedState::Done]);
}

#[test]
fn split_across_chunks_parses_once() {
    let mut scanner = Scanner::new();
    let sequence = b"\x1b]7501;state=idle\x1b\\";
    let (last, prefix) = sequence.split_last().unwrap();
    for byte in prefix {
        assert!(scanner.feed(&[*byte]).is_empty());
    }
    let reports = scanner.feed(&[*last]);
    assert_eq!(reports.len(), 1);
    assert_eq!(reports.first().unwrap().state, ReportedState::Idle);
    assert!(scanner.feed(b"more output").is_empty());
}

#[test]
fn ignores_other_osc_numbers() {
    let mut scanner = Scanner::new();
    assert!(scanner.feed(b"\x1b]0;title\x07").is_empty());
    assert!(scanner.feed(b"\x1b]75010;state=done\x1b\\").is_empty());
    assert_eq!(scanner.feed(b"\x1b]7501;state=working\x07").len(), 1);
}

#[test]
fn unterminated_osc_does_not_swallow_next_report() {
    let mut oversized = b"\x1b]7501;state=done:extra=".to_vec();
    oversized.resize(b"\x1b]7501;".len() + 4_097, b'x');
    for prefix in [b"\x1b]0;title".as_slice(), oversized.as_slice()] {
        let mut scanner = Scanner::new();
        assert!(scanner.feed(prefix).is_empty());
        assert!(scanner.feed(b"\x1b").is_empty());
        let reports = scanner.feed(b"]7501;state=working\x07");
        assert_eq!(reports.len(), 1);
        assert_eq!(reports.first().unwrap().state, ReportedState::Working);
    }
}

#[test]
fn esc_inside_7501_body_aborts_it_and_next_report_parses() {
    for suffix in [
        b"]7501;state=idle\x1b\\".as_slice(),
        b"\x1b]7501;state=idle\x1b\\",
        b"[0m\x1b]7501;state=idle\x1b\\",
    ] {
        let mut scanner = Scanner::new();
        assert!(scanner.feed(b"\x1b]7501;state=done\x1b").is_empty());
        let reports = scanner.feed(suffix);
        assert_eq!(reports.len(), 1);
        assert_eq!(reports.first().unwrap().state, ReportedState::Idle);
    }
}

#[test]
fn oversized_body_is_dropped_and_scanner_recovers() {
    let mut scanner = Scanner::new();
    let mut body = b"state=done:extra=".to_vec();
    body.resize(4_096, b'x');
    let mut sequence = b"\x1b]7501;".to_vec();
    sequence.extend_from_slice(&body);
    sequence.extend_from_slice(b"\x1b\\");
    assert_eq!(scanner.feed(&sequence).len(), 1);
    assert!(parse_body(&body).is_some());

    body.push(b'x');
    assert!(parse_body(&body).is_none());
    assert!(scanner.feed(b"\x1b]7501;").is_empty());
    assert!(scanner.feed(&body).is_empty());
    assert!(scanner.feed(b"\x1b").is_empty());
    let reports = scanner.feed(b"\\\x1b]7501;state=idle\x07");
    assert_eq!(reports.len(), 1);
    assert_eq!(reports.first().unwrap().state, ReportedState::Idle);
}

#[test]
fn base64_title_decoded() {
    assert_eq!(
        parse_body(
            b"state=blocked:id=build/linux:app=cargo:progress=42:kind=auth:title=aMOp:msg=Z28="
        ),
        Some(Report {
            state: ReportedState::Blocked,
            id: Some("build/linux".into()),
            app: Some("cargo".into()),
            kind: Some(BlockedKind::Auth),
            progress: Some(42),
            title: Some("hé".into()),
            msg: Some("go".into()),
        })
    );
    assert_eq!(
        parse_body(b"state=working:title=Z28")
            .unwrap()
            .title
            .as_deref(),
        Some("go")
    );
}

#[test]
fn progress_out_of_range_dropped() {
    for body in [
        b"state=working:progress=101".as_slice(),
        b"state=working:progress=-1",
        b"state=working:progress=+1",
        b"state=done:progress=50",
    ] {
        assert_eq!(parse_body(body).unwrap().progress, None);
    }
    assert_eq!(
        parse_body(b"state=working:progress=0").unwrap().progress,
        Some(0)
    );
    assert_eq!(
        parse_body(b"state=blocked:progress=100").unwrap().progress,
        Some(100)
    );
}

#[test]
fn missing_state_dropped() {
    for body in [b"app=cargo".as_slice(), b"state=unknown", b"state=?", b"?"] {
        assert!(parse_body(body).is_none());
    }
    assert!(Scanner::new().feed(b"\x1b]7501;state=?\x07").is_empty());
}

#[test]
fn kind_only_on_blocked() {
    assert_eq!(parse_body(b"state=error:kind=auth").unwrap().kind, None);
    assert_eq!(
        parse_body(b"state=blocked:kind=unknown").unwrap().kind,
        None
    );
    assert_eq!(
        parse_body(b"state=blocked:kind=permission").unwrap().kind,
        Some(BlockedKind::Permission)
    );
    assert_eq!(
        parse_body(b"state=blocked:kind=question").unwrap().kind,
        Some(BlockedKind::Question)
    );
}

#[test]
fn invalid_base64_text_is_dropped() {
    for body in [
        b"state=idle:title=%%%".as_slice(),
        b"state=idle:msg=/w==",
        b"state=idle:msg=G1s=",
    ] {
        assert!(parse_body(body).is_none());
    }
}
