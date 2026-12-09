use super::strip_queries;

fn strip(bytes: &[u8]) -> Vec<u8> {
    strip_queries(bytes)
}

#[test]
fn keeps_plain_output_and_styling() {
    let input = b"hello \x1b[1;31mred\x1b[0m \x1b]0;title\x07\x1b[?1049h\x1b[2J";
    assert_eq!(strip(input), input.to_vec());
}

#[test]
fn removes_status_and_attribute_queries() {
    assert_eq!(strip(b"a\x1b[6nb\x1b[5nc\x1b[?6nd"), b"abcd");
    assert_eq!(strip(b"a\x1b[cb\x1b[0cc\x1b[>cd\x1b[=ce"), b"abcde");
    assert_eq!(strip(b"a\x1b[?2004$pb\x1b[>qc\x1b[?ud"), b"abcd");
    assert_eq!(strip(b"a\x05b"), b"ab");
}

#[test]
fn removes_only_reporting_window_operations() {
    assert_eq!(strip(b"a\x1b[14tb\x1b[18;0tc"), b"abc");
    assert_eq!(
        strip(b"a\x1b[22;0tb\x1b[8;24;80tc"),
        b"a\x1b[22;0tb\x1b[8;24;80tc"
    );
}

#[test]
fn keeps_sequences_that_share_final_bytes_with_queries() {
    assert_eq!(
        strip(b"\x1b[>1u\x1b[<u\x1b[2 q"),
        b"\x1b[>1u\x1b[<u\x1b[2 q"
    );
}

#[test]
fn removes_osc_and_dcs_queries() {
    assert_eq!(strip(b"a\x1b]11;?\x07b\x1b]52;c;?\x1b\\c"), b"abc");
    assert_eq!(strip(b"a\x1bP+q544e\x1b\\b\x1bP$qm\x1b\\c"), b"abc");
    let kept = b"\x1b]8;;https://x\x1b\\link\x1b]8;;\x1b\\";
    assert_eq!(strip(kept), kept.to_vec());
}

#[test]
fn keeps_incomplete_trailing_sequences() {
    assert_eq!(strip(b"a\x1b[6"), b"a\x1b[6");
    assert_eq!(strip(b"a\x1b]11;?"), b"a\x1b]11;?");
    assert_eq!(strip(b"a\x1b"), b"a\x1b");
}

#[test]
fn keeps_korean_text() {
    let input = "한글 출력\x1b[6n끝".as_bytes();
    assert_eq!(strip(input), "한글 출력끝".as_bytes());
}
