//! Wire compatibility tests for the computer-use helper.

use krill_protocol::computer::{ComputerCall, HelperRequest, HelperResponse};
use serde_json::json;

#[test]
fn helper_request_matches_orca_line_json() {
    let request = HelperRequest {
        id: 7,
        call: ComputerCall {
            method: "typeText".into(),
            params: serde_json::from_value(
                json!({"app": "pid:42", "text": "one\ntwo", "noScreenshot": true}),
            )
            .expect("object"),
        },
        token: "token".into(),
    };
    let mut encoded = serde_json::to_string(&request).expect("serialize request");
    encoded.push('\n');
    assert_eq!(encoded.lines().count(), 1);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&encoded).expect("request object"),
        json!({"id": 7, "method": "typeText", "params": {"app": "pid:42", "text": "one\ntwo", "noScreenshot": true}, "token": "token"})
    );
}

#[test]
fn reads_helper_results_and_errors() {
    let success: HelperResponse =
        serde_json::from_value(json!({"id": 1, "ok": true, "result": {"ok": true}}))
            .expect("helper result");
    assert!(success.outcome.ok);
    assert_eq!(success.outcome.result, Some(json!({"ok": true})));
    let failure: HelperResponse = serde_json::from_value(json!({
        "id": 2, "ok": false, "error": {"code": "permission_denied", "message": "not authorized"}
    }))
    .expect("helper error");
    assert!(!failure.outcome.ok);
    assert_eq!(
        failure.outcome.error.expect("error payload").code,
        "permission_denied"
    );
}
