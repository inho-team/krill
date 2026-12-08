//! Integration tests for the krill wire protocol.

use krill_protocol::hello::{Hello, PROTOCOL, check};
use krill_protocol::rpc::{Request, Response, RpcError};
use krill_protocol::wire::{Frame, FrameReader, Kind, MAX_PAYLOAD, WireError, encode};
use serde_json::{Value, json};

fn header(channel: u32, kind: u8, len: u32) -> Vec<u8> {
    let mut bytes = channel.to_le_bytes().to_vec();
    bytes.push(kind);
    bytes.extend_from_slice(&len.to_le_bytes());
    bytes
}

#[test]
fn roundtrip_every_kind() {
    let channel = 0x0102_0304;
    let frames = [
        (0, Kind::Data, vec![0, 42, 255]),
        (1, Kind::Credit, 512_u32.to_le_bytes().to_vec()),
        (2, Kind::Close, Vec::new()),
        (3, Kind::Resize, vec![80, 0, 24, 0]),
    ]
    .map(|(code, kind, payload)| {
        (
            code,
            Frame {
                channel,
                kind,
                payload,
            },
        )
    });

    let mut reader = FrameReader::new();
    for (code, frame) in &frames {
        let mut expected = header(channel, *code, u32::try_from(frame.payload.len()).unwrap());
        expected.extend_from_slice(&frame.payload);
        let bytes = encode(frame).unwrap();
        assert_eq!(bytes, expected);
        reader.push(&bytes);
    }

    for (_, frame) in frames {
        assert_eq!(reader.next().unwrap(), Some(frame));
    }
    assert_eq!(reader.next().unwrap(), None);
}

#[test]
fn split_header_and_payload_across_pushes() {
    let frame = Frame {
        channel: 42,
        kind: Kind::Data,
        payload: b"krill".to_vec(),
    };
    let bytes = encode(&frame).unwrap();
    let mut reader = FrameReader::new();
    let (last, prefix) = bytes.split_last().unwrap();

    for byte in prefix {
        reader.push(&[*byte]);
        assert_eq!(reader.next().unwrap(), None);
    }
    reader.push(&[*last]);
    assert_eq!(reader.next().unwrap(), Some(frame));
    assert_eq!(reader.next().unwrap(), None);
}

#[test]
fn oversize_len_is_rejected() {
    let len = MAX_PAYLOAD + 1;
    let mut reader = FrameReader::new();
    reader.push(&header(0, 0, u32::try_from(len).unwrap()));
    assert_eq!(reader.next(), Err(WireError::TooLarge { len }));

    let frame = Frame {
        channel: 0,
        kind: Kind::Data,
        payload: vec![0; len],
    };
    assert_eq!(encode(&frame), Err(WireError::TooLarge { len }));
}

#[test]
fn unknown_kind_is_rejected() {
    let mut reader = FrameReader::new();
    reader.push(&header(0, 9, 1));
    assert_eq!(reader.next(), Err(WireError::UnknownKind(9)));
}

#[test]
fn hello_check_rejects_protocol_mismatch() {
    let client = Hello {
        protocol: PROTOCOL,
        build_id: "client".into(),
        methods: Vec::new(),
    };
    let mut server = Hello {
        protocol: PROTOCOL,
        build_id: "server".into(),
        methods: vec!["ls".into()],
    };
    assert!(check(&client, &server).is_ok());

    server.protocol += 1;
    assert!(check(&client, &server).is_err());
}

#[test]
fn rpc_envelopes_roundtrip() {
    let request = Request {
        id: u64::MAX,
        method: "ls".into(),
        params: Value::Null,
    };
    let request_json = json!({"jsonrpc": "2.0", "id": u64::MAX, "method": "ls"});
    assert_eq!(serde_json::to_value(&request).unwrap(), request_json);
    assert_eq!(
        serde_json::from_value::<Request>(request_json).unwrap(),
        request
    );

    let success = Response {
        id: 1,
        result: Ok(Value::Null),
    };
    let success_json = json!({"jsonrpc": "2.0", "id": 1, "result": null});
    assert_eq!(serde_json::to_value(&success).unwrap(), success_json);
    assert_eq!(
        serde_json::from_value::<Response>(success_json).unwrap(),
        success
    );

    let failure = Response {
        id: 2,
        result: Err(RpcError {
            code: -32601,
            data: None,
            message: "Unknown method".into(),
        }),
    };
    let error = json!({"code": -32601, "message": "Unknown method"});
    let failure_json = json!({"jsonrpc": "2.0", "id": 2, "error": error});
    assert_eq!(serde_json::to_value(&failure).unwrap(), failure_json);
    assert_eq!(
        serde_json::from_value::<Response>(failure_json).unwrap(),
        failure
    );

    let invalid = json!({"jsonrpc": "2.0", "id": 2, "result": null, "error": error});
    assert!(serde_json::from_value::<Response>(invalid).is_err());
}

#[test]
fn legacy_rpc_error_deserializes_without_data() {
    let json = json!({"code": -32001, "message": "unknown_terminal"});
    let error: RpcError = serde_json::from_value(json.clone()).unwrap();
    assert_eq!(error.data, None);
    assert_eq!(serde_json::to_value(error).unwrap(), json);
}

#[test]
fn rpc_error_round_trips_next_hint() {
    let error = RpcError::with_next(-32001, "not_found", "krill terminal list");
    let json = serde_json::to_value(&error).unwrap();
    assert_eq!(json["data"]["next"], "krill terminal list");
    assert_eq!(serde_json::from_value::<RpcError>(json).unwrap(), error);
}
