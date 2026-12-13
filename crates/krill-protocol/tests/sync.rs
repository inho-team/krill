//! Wire tests for host synchronization.

use krill_protocol::sync::{
    FRAME_CHUNK, FRAME_CONTROL, MAX_SYNC_SESSION_BYTES, RefRejection, RefTip, SYNC_CHUNK_BYTES,
    SyncControl, SyncHello,
};
use serde_json::json;

#[test]
fn sync_control_json_round_trip() {
    let tip = RefTip {
        name: "refs/heads/main".into(),
        commit: "abc".into(),
    };
    let hello = SyncControl::Hello(SyncHello {
        host_id: "h_peer".into(),
        refs: vec![tip.clone()],
        pending_batch: Some(7),
    });
    assert_eq!(
        serde_json::to_value(&hello).unwrap(),
        json!({
            "kind": "hello", "host_id": "h_peer",
            "refs": [{"name": "refs/heads/main", "commit": "abc"}], "pending_batch": 7
        })
    );
    let done = SyncControl::Done {
        accepted: vec![tip],
        rejected: vec![RefRejection {
            name: "refs/heads/other".into(),
            reason: "unsupported_ref".into(),
        }],
    };
    for (control, kind) in [
        (hello, "hello"),
        (SyncControl::BundleStart { bytes: 123 }, "bundle_start"),
        (
            SyncControl::BundleEnd {
                sha256: "abcdef".into(),
            },
            "bundle_end",
        ),
        (SyncControl::Nothing, "nothing"),
        (done, "done"),
        (
            SyncControl::Error {
                code: "bad_bundle".into(),
            },
            "error",
        ),
    ] {
        let value = serde_json::to_value(&control).unwrap();
        assert_eq!(value["kind"], kind);
        assert_eq!(
            serde_json::from_value::<SyncControl>(value).unwrap(),
            control
        );
    }
    assert_eq!(FRAME_CONTROL, 0);
    assert_eq!(FRAME_CHUNK, 1);
    assert_eq!(SYNC_CHUNK_BYTES, 60 * 1024);
    assert_eq!(MAX_SYNC_SESSION_BYTES, 512 * 1024 * 1024);
}
