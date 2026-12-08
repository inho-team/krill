//! Integration tests for replaying terminal output from bounded history.

use krill_core::tail::{TAIL_BYTES, Tail, TailSlice};

#[test]
fn keeps_last_capacity_bytes() {
    let mut tail = Tail::new(4);
    tail.append(b"abc");
    tail.append(b"def");

    assert_eq!(TAIL_BYTES, 1 << 20);
    assert_eq!(tail.end_offset(), 6);
    assert_eq!(tail.since(2).bytes, b"cdef");
    assert_eq!(tail.since(4).bytes, b"ef");
    assert!(!tail.since(2).lost);
}

#[test]
fn since_current_offset_is_empty() {
    let mut tail = Tail::new(4);
    tail.append(b"abc");

    let expected = TailSlice {
        start: 3,
        bytes: Vec::new(),
        lost: false,
    };
    assert_eq!(tail.since(tail.end_offset()), expected);
    assert_eq!(tail.since(u64::MAX), expected);
}

#[test]
fn since_trimmed_offset_reports_lost() {
    let mut tail = Tail::new(3);
    tail.append(b"abcdef");

    assert_eq!(
        tail.since(1),
        TailSlice {
            start: 3,
            bytes: b"def".to_vec(),
            lost: true,
        }
    );
}

#[test]
fn trim_never_starts_inside_escape() {
    for sequence in [
        b"\x1b[1;31m".as_slice(),
        b"\x1b]0;title\x07",
        b"\x1b]0;title\x1b\\",
        b"\x1bP1;2|payload\x1b\\",
    ] {
        for cut in 1..sequence.len() {
            let mut tail = Tail::new(sequence.len() - cut + 1);
            for byte in sequence {
                tail.append(std::slice::from_ref(byte));
            }
            tail.append(b"!");

            let replay = tail.since(0);
            assert_eq!(replay.start, sequence.len() as u64);
            assert_eq!(replay.bytes, b"!");
            assert!(replay.lost);
        }
    }
}

#[test]
fn trim_never_starts_inside_utf8() {
    let mut tail = Tail::new(4);
    tail.append(b"x\xf0\x9f");
    tail.append(b"\x90\x9f!");

    let replay = tail.since(0);
    assert_eq!(replay.start, 5);
    assert_eq!(replay.bytes, b"!");
    assert!(replay.lost);
}

#[test]
fn split_string_recovers_after_its_entire_prefix_is_evicted() {
    let mut tail = Tail::new(4);
    tail.append(b"\x1bP1;2|payload\x07\x1b");

    assert!(tail.since(0).bytes.is_empty());
    assert_eq!(tail.since(0).start, tail.end_offset());

    tail.append(b"\\ok");
    assert_eq!(tail.since(0).bytes, b"ok");
    assert_eq!(tail.since(0).start, tail.end_offset() - 2);
}

#[test]
fn exact_resume_offset_can_continue_an_untrimmed_sequence() {
    let mut tail = Tail::new(8);
    tail.append(b"\x1b[31m!");

    assert_eq!(
        tail.since(3),
        TailSlice {
            start: 3,
            bytes: b"1m!".to_vec(),
            lost: false,
        }
    );
}

#[test]
fn zero_capacity_tracks_the_offset_without_retaining_bytes() {
    let mut tail = Tail::new(0);
    tail.append(b"hello");
    tail.append(b"world");

    assert_eq!(tail.end_offset(), 10);
    assert_eq!(
        tail.since(0),
        TailSlice {
            start: 10,
            bytes: Vec::new(),
            lost: true,
        }
    );
}
