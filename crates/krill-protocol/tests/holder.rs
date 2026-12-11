//! Integration tests for the core-to-holder wire protocol.

use krill_protocol::holder::{
    CoreHello, HeldTerm, HolderWelcome, Msg, Reader, SpawnReq, VERSION, WireError, encode,
};
use krill_protocol::wire::{MAX_PAYLOAD, WireError as FrameError};

fn header(kind: u8, term: u32, len: u32) -> Vec<u8> {
    let mut bytes = vec![kind];
    bytes.extend_from_slice(&term.to_le_bytes());
    bytes.extend_from_slice(&len.to_le_bytes());
    bytes
}

fn core_messages(term: u32) -> [(u8, u32, Msg); 9] {
    [
        (
            1,
            0,
            Msg::Hello(CoreHello {
                version: VERSION,
                build_id: "core".into(),
                generation: 12,
            }),
        ),
        (
            2,
            term,
            Msg::Spawn(SpawnReq {
                term,
                argv: vec!["sh".into(), "-l".into()],
                cwd: "/tmp".into(),
                env: vec![("TERM".into(), "xterm".into())],
                cols: 80,
                rows: 24,
            }),
        ),
        (
            3,
            term,
            Msg::Input {
                term,
                bytes: vec![0, 27, 255],
            },
        ),
        (
            4,
            term,
            Msg::Resize {
                term,
                cols: 120,
                rows: 30,
            },
        ),
        (5, term, Msg::Signal { term, signal: 15 }),
        (6, term, Msg::Release { term }),
        (7, 0, Msg::Goodbye),
        (9, 0, Msg::Drain),
        (10, term, Msg::Viewers { term, count: 3 }),
    ]
}

fn holder_messages(term: u32) -> [(u8, u32, Msg); 7] {
    let raw = vec![0, 27, 255];
    [
        (
            101,
            0,
            Msg::Welcome(HolderWelcome {
                version: VERSION,
                build_id: "holder".into(),
                pid: 10,
                draining: true,
                input_receipts: false,
                terms: vec![HeldTerm {
                    term,
                    pid: 11,
                    cols: 80,
                    rows: 24,
                    offset: 123,
                    exited: false,
                }],
            }),
        ),
        (
            102,
            term,
            Msg::Tail {
                term,
                offset: 123,
                bytes: raw.clone(),
            },
        ),
        (
            103,
            term,
            Msg::Output {
                term,
                offset: 126,
                bytes: raw.clone(),
            },
        ),
        (104, term, Msg::Spawned { term, pid: 11 }),
        (
            105,
            term,
            Msg::SpawnFailed {
                term,
                error: "draining".into(),
            },
        ),
        (
            106,
            term,
            Msg::Exited {
                term,
                code: None,
                signal: Some(15),
            },
        ),
        (107, term, Msg::Status { term, report: raw }),
    ]
}

#[test]
fn roundtrip_every_message() {
    let term = 0x0102_0304;
    let requests = core_messages(term);
    let responses = holder_messages(term);
    let mut reader = Reader::new();
    for (kind, term, message) in requests.iter().chain(&responses) {
        let bytes = encode(message).unwrap();
        let len = u32::try_from(bytes.len() - 9).unwrap();
        assert!(bytes.starts_with(&header(*kind, *term, len)));
        let payload = &bytes[9..];
        match message {
            Msg::Input { bytes, .. } | Msg::Status { report: bytes, .. } => {
                assert_eq!(payload, bytes);
            }
            Msg::Tail { offset, bytes, .. } | Msg::Output { offset, bytes, .. } => {
                assert_eq!(&payload[..8], &offset.to_le_bytes());
                assert_eq!(&payload[8..], bytes);
            }
            Msg::Release { .. } | Msg::Goodbye | Msg::Drain => assert!(payload.is_empty()),
            _ => assert!(
                serde_json::from_slice::<serde_json::Value>(payload)
                    .unwrap()
                    .is_object()
            ),
        }
        reader.push(&bytes);
    }
    for (_, _, message) in requests.into_iter().chain(responses) {
        assert_eq!(reader.next().unwrap(), Some(message));
    }
    assert_eq!(reader.next().unwrap(), None);
}

#[test]
fn large_output_stays_raw() {
    let term = 42;
    let offset = 0x0102_0304_0506_0708_u64;
    let bytes = vec![255; 1 << 20];
    let encoded = encode(&Msg::Output {
        term,
        offset,
        bytes: bytes.clone(),
    })
    .unwrap();
    assert_eq!(encoded.len(), 9 + 8 + bytes.len());
    assert_eq!(&encoded[9..17], &offset.to_le_bytes());
    assert_eq!(&encoded[17..], bytes);
}

#[test]
fn unknown_kind_rejected() {
    let mut reader = Reader::new();
    reader.push(&header(8, 0, 1));
    assert!(matches!(
        reader.next(),
        Err(WireError::Frame(FrameError::UnknownKind(8)))
    ));
}

#[test]
fn split_header_and_payload_across_pushes() {
    let message = Msg::Input {
        term: 42,
        bytes: b"krill".to_vec(),
    };
    let encoded = encode(&message).unwrap();
    let (last, prefix) = encoded.split_last().unwrap();
    let mut reader = Reader::default();
    for byte in prefix {
        reader.push(&[*byte]);
        assert_eq!(reader.next().unwrap(), None);
    }
    reader.push(&[*last]);
    assert_eq!(reader.next().unwrap(), Some(message));
    assert_eq!(reader.next().unwrap(), None);
}

#[test]
fn oversized_payload_rejected() {
    let len = MAX_PAYLOAD + 1;
    let mut reader = Reader::new();
    reader.push(&header(103, 42, u32::try_from(len).unwrap()));
    assert!(
        matches!(reader.next(), Err(WireError::Frame(FrameError::TooLarge { len: actual })) if actual == len)
    );
    assert!(matches!(
        encode(&Msg::Output {
            term: 42,
            offset: 0,
            bytes: vec![0; len - 8]
        }),
        Err(WireError::Frame(FrameError::TooLarge { len: actual })) if actual == len
    ));
}

#[test]
fn malformed_payload_rejected() {
    let mut reader = Reader::new();
    reader.push(&header(1, 0, 1));
    reader.push(b"{");
    assert!(matches!(reader.next(), Err(WireError::Json(_))));

    for (kind, payload) in [(102, &b"short"[..]), (9, &b"x"[..])] {
        let mut reader = Reader::new();
        reader.push(&header(kind, 0, u32::try_from(payload.len()).unwrap()));
        reader.push(payload);
        assert!(
            matches!(reader.next(), Err(WireError::InvalidPayload { kind: actual, len }) if actual == kind && len == payload.len())
        );
    }
}
