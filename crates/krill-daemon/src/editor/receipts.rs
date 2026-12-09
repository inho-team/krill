//! Bounded replay of successful editor mutations within a connection.

use std::collections::{BTreeMap, VecDeque};
use std::sync::{Arc, Mutex, PoisonError};

use krill_core::receipts::{PayloadHash, payload_hash};
use krill_protocol::editor::EditKey;
use krill_protocol::errors::REQUEST_CONFLICT;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::{ConnId, EditorError};

const MAX_ENTRIES: usize = 256;
const MAX_RESULT_BYTES: usize = 64 * 1024;

type ConnectionReceipts = Mutex<VecDeque<Receipt>>;

#[derive(Default)]
pub(crate) struct Receipts {
    entries: Mutex<BTreeMap<ConnId, Arc<ConnectionReceipts>>>,
}

struct Receipt {
    id: String,
    fingerprint: PayloadHash,
    completed: bool,
    result: Option<Value>,
}

impl Receipts {
    pub(crate) fn run(
        &self,
        conn: ConnId,
        method: &str,
        key: &EditKey,
        params: &Value,
        f: impl FnOnce() -> Result<Value, RpcError>,
    ) -> Result<Value, RpcError> {
        self.run_with_replay(conn, method, key, params, |_| f())
    }

    pub(crate) fn run_with_replay(
        &self,
        conn: ConnId,
        method: &str,
        key: &EditKey,
        params: &Value,
        f: impl FnOnce(bool) -> Result<Value, RpcError>,
    ) -> Result<Value, RpcError> {
        let mut payload = params.clone();
        if let Some(object) = payload.as_object_mut() {
            let _removed = object.remove("key");
        }
        let fingerprint = payload_hash(method, &payload);
        let connection = Arc::clone(
            self.entries
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .entry(conn)
                .or_default(),
        );
        let mut receipts = connection.lock().unwrap_or_else(PoisonError::into_inner);
        let prior = receipts
            .iter()
            .position(|receipt| receipt.id == key.request_id)
            .and_then(|index| receipts.remove(index));
        let mut receipt = prior.unwrap_or_else(|| Receipt {
            id: key.request_id.clone(),
            fingerprint,
            completed: false,
            result: None,
        });
        if receipt.fingerprint != fingerprint {
            receipts.push_back(receipt);
            return Err(EditorError::code(
                REQUEST_CONFLICT,
                "request ID already names a different edit",
            )
            .into());
        }
        let result = receipt
            .result
            .clone()
            .map_or_else(|| f(receipt.completed), Ok);
        if !receipt.completed
            && let Ok(value) = &result
        {
            if serde_json::to_vec(value).is_ok_and(|bytes| bytes.len() <= MAX_RESULT_BYTES) {
                receipt.result = Some(value.clone());
            }
            receipt.completed = true;
        }
        receipts.push_back(receipt);
        if receipts.len() > MAX_ENTRIES {
            let _oldest = receipts.pop_front();
        }
        result
    }

    pub(crate) fn forget(&self, conn: ConnId) {
        let _removed = self
            .entries
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&conn);
    }
}
