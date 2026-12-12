//! Connection-scoped replies that can complete from another thread.

use std::collections::VecDeque;
use std::io::{self, Write};
use std::sync::{Arc, Mutex, Weak};

use krill_protocol::{
    errors,
    rpc::{Response, RpcError},
};
use serde_json::{Value, json};

use crate::platform::Wake;

use super::connection::{RESPONSE_BYTES, lock, oversized_response};

const MAX_PENDING: usize = 64;
const CONTROL_RESERVE: usize = 8;

pub(crate) struct ReplySink {
    state: Mutex<State>,
    wake: Weak<Wake>,
}

#[derive(Default)]
struct State {
    responses: VecDeque<Response>,
    pending: usize,
    closed: bool,
}

impl ReplySink {
    pub(crate) fn new(wake: Weak<Wake>) -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::default(),
            wake,
        })
    }

    pub(crate) fn defer(self: &Arc<Self>, id: u64) -> Option<DeferredReply> {
        self.defer_with_limit(id, MAX_PENDING)
    }

    pub(crate) fn defer_control(self: &Arc<Self>, id: u64) -> Option<DeferredReply> {
        self.defer_with_limit(id, MAX_PENDING + CONTROL_RESERVE)
    }

    fn defer_with_limit(self: &Arc<Self>, id: u64, limit: usize) -> Option<DeferredReply> {
        let mut state = lock(&self.state);
        if state.closed
            || state.pending >= limit
            || state.pending + state.responses.len() >= 2 * limit
        {
            return None;
        }
        state.pending += 1;
        Some(DeferredReply {
            id: Some(id),
            sink: Arc::clone(self),
        })
    }

    pub(super) fn close(&self) {
        let mut state = lock(&self.state);
        state.closed = true;
        state.responses.clear();
    }

    pub(crate) fn next(&self) -> Option<Response> {
        lock(&self.state).responses.pop_front()
    }

    fn send(&self, id: u64, result: Result<Value, RpcError>) {
        let response = bounded_response(Response { id, result });
        let mut state = lock(&self.state);
        state.pending -= 1;
        if state.closed {
            return;
        }
        state.responses.push_back(response);
        drop(state);
        if let Some(wake) = self.wake.upgrade() {
            wake.notify();
        }
    }
}

fn bounded_response(response: Response) -> Response {
    let mut size = ResponseSize(krill_protocol::wire::HEADER);
    // Count the wire payload before retaining a potentially large result in the queue.
    if serde_json::to_writer(&mut size, &response).is_ok() && size.0 > RESPONSE_BYTES {
        oversized_response(response.id, size.0, RESPONSE_BYTES)
    } else {
        response
    }
}

struct ResponseSize(usize);

impl Write for ResponseSize {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0 = self.0.saturating_add(bytes.len());
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

pub(crate) struct DeferredReply {
    id: Option<u64>,
    sink: Arc<ReplySink>,
}

impl DeferredReply {
    pub(crate) fn send(mut self, result: Result<Value, RpcError>) {
        if let Some(id) = self.id.take() {
            self.sink.send(id, result);
        }
    }
}

impl Drop for DeferredReply {
    fn drop(&mut self) {
        if let Some(id) = self.id.take() {
            self.sink.send(
                id,
                Err(RpcError {
                    code: -32000,
                    message: errors::LSP_ERROR.into(),
                    data: Some(json!({"reason": "dropped"})),
                }),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Weak;

    use serde_json::json;

    use super::ReplySink;

    #[test]
    fn deferred_cap_is_64() {
        let sink = ReplySink::new(Weak::new());
        let mut pending: Vec<_> = (0..64).map(|id| sink.defer(id).unwrap()).collect();
        assert!(sink.defer(64).is_none());
        let control = sink.defer_control(65).unwrap();
        assert!(sink.defer(66).is_none());
        control.send(Ok(json!({})));
        assert!(sink.next().is_some());
        pending.pop().unwrap().send(Ok(json!({"answer": 42})));
        assert!(sink.defer(64).is_some());
        assert_eq!(sink.next().unwrap().result.unwrap(), json!({"answer": 42}));
    }

    #[test]
    fn send_after_close_is_dropped() {
        let sink = ReplySink::new(Weak::new());
        let reply = sink.defer(1).unwrap();
        sink.close();
        reply.send(Ok(json!(42)));
        assert!(sink.next().is_none());
        assert!(sink.defer(2).is_none());
    }

    #[test]
    fn drop_without_send_reports_error() {
        let sink = ReplySink::new(Weak::new());
        drop(sink.defer(1).unwrap());
        let reply = sink.next().unwrap();
        assert_eq!(reply.id, 1);
        let error = reply.result.unwrap_err();
        assert_eq!(error.message, "lsp_error");
        assert_eq!(error.data.unwrap()["reason"], "dropped");
    }
}
