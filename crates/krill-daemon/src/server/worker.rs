use std::io;
use std::sync::Arc;

use krill_protocol::api;
use krill_protocol::hello::{self, Hello};
use krill_protocol::rpc::{Request, Response, RpcError};
use krill_protocol::wire::{Frame, Kind};
use serde_json::Value;

use crate::editor::Peer;
use crate::runtime::diagnostic;

use super::connection::{Connection, RESPONSE_BYTES, lock};
use super::methods::{self, CallContext, Reply, rpc_error};
use super::writer::AfterReply;
use super::{ConnectionOrigin, Server};

pub(super) fn run<'a>(connection: &Connection<'a>, server: &'a Server, peer: Peer) {
    let mut worker = Worker {
        connection,
        server,
        peer,
        greeted: false,
        desktop: false,
        next_channel: 1,
    };
    while let Some(frame) = connection.next_request() {
        if frame.channel != 0 {
            worker.stream_input(&frame);
            continue;
        }
        match worker.request(&frame.payload) {
            Ok(AfterReply::Continue) => {}
            Ok(AfterReply::Close | AfterReply::Stop) => break,
            Err(error) => {
                if !connection.closed() {
                    diagnostic(format_args!("cannot queue RPC response: {error}"));
                }
                connection.close();
                break;
            }
        }
    }
}

struct Worker<'a, 'b> {
    connection: &'b Connection<'a>,
    server: &'a Server,
    peer: Peer,
    greeted: bool,
    /// The peer introduced itself as the desktop app (`client_kind` in its hello).
    ///
    /// Self-declared, so any local process can claim it; see `methods::wiki::decide`.
    desktop: bool,
    next_channel: u32,
}

impl Worker<'_, '_> {
    fn request(&mut self, payload: &[u8]) -> io::Result<AfterReply> {
        let Ok(request) = serde_json::from_slice::<Request>(payload) else {
            return self.reply(
                request_id(payload),
                Err(rpc_error(-32700, "parse_error")),
                None,
                AfterReply::Continue,
                RESPONSE_BYTES,
            );
        };
        let id = request.id;
        if request.method == api::HELLO {
            let (result, after) = self.hello(request.params);
            return self.reply(id, result, None, after, RESPONSE_BYTES);
        }
        if !matches!(self.peer.origin, ConnectionOrigin::Local)
            && matches!(
                request.method.as_str(),
                api::REMOTE_ENABLE
                    | api::REMOTE_DISABLE
                    | api::REMOTE_PAIR_OFFER
                    | krill_protocol::push::PUSH_GATEWAY_SET
                    | krill_protocol::agent::AGENT_SESSION_REPORT
                    | krill_protocol::editor::DOC_RECOVERY_LIST
                    | krill_protocol::editor::DOC_RECOVERY_READ
            )
        {
            return self.reply(
                id,
                Err(rpc_error(-32000, "local_only")),
                None,
                AfterReply::Continue,
                RESPONSE_BYTES,
            );
        }
        if !self.greeted && !matches!(request.method.as_str(), api::DAEMON_INFO | api::DAEMON_STOP)
        {
            return self.reply(
                id,
                Err(rpc_error(-32000, "hello_required")),
                None,
                AfterReply::Continue,
                RESPONSE_BYTES,
            );
        }
        self.dispatch_request(request)
    }

    fn dispatch_request(&mut self, request: Request) -> io::Result<AfterReply> {
        let id = request.id;
        let channel_id = self.connection.allocate_channel(self.next_channel);
        let limit = methods::reply_limit(&request.method);
        // A fast search may finish while its start response is being queued.
        let _pending_search_reply = (request.method == krill_protocol::editor::SEARCH_TEXT)
            .then(|| self.server.editor.outbox.pause(self.peer.conn));
        let Reply {
            result,
            channel,
            stop,
            deferred,
        } = methods::dispatch(
            self.server,
            CallContext {
                peer: &self.peer,
                desktop: self.desktop,
                sink: &self.connection.sink,
                next_channel: channel_id,
                wake: Arc::downgrade(&self.connection.wake),
            },
            request,
        );
        if deferred {
            return Ok(AfterReply::Continue);
        }
        let activate = if let (Some(id), Some(channel)) = (channel_id, channel) {
            self.connection.insert_channel(id, channel);
            self.next_channel = id.checked_add(1).unwrap_or(0);
            Some(id)
        } else {
            None
        };
        self.reply(
            id,
            result,
            activate,
            if stop {
                AfterReply::Stop
            } else {
                AfterReply::Continue
            },
            limit,
        )
    }

    fn reply(
        &self,
        id: u64,
        result: Result<Value, RpcError>,
        activate: Option<u32>,
        after: AfterReply,
        limit: usize,
    ) -> io::Result<AfterReply> {
        self.connection
            .reply(&Response { id, result }, activate, after, limit)?;
        Ok(after)
    }

    fn hello(&mut self, params: Value) -> (Result<Value, RpcError>, AfterReply) {
        self.desktop = params.get("client_kind").and_then(Value::as_str) == Some("desktop");
        let server = Hello {
            protocol: hello::PROTOCOL,
            build_id: self.server.build_id.clone(),
            methods: api::METHODS.iter().map(|name| (*name).to_owned()).collect(),
        };
        match serde_json::from_value::<Hello>(params) {
            Ok(client) if hello::check(&client, &server).is_ok() => {
                self.greeted = true;
                (methods::value(server), AfterReply::Continue)
            }
            Ok(_) => (
                Err(rpc_error(-32000, "protocol_mismatch")),
                AfterReply::Close,
            ),
            Err(error) => (
                Err(rpc_error(-32602, error.to_string())),
                AfterReply::Continue,
            ),
        }
    }

    fn stream_input(&self, frame: &Frame) {
        if frame.kind == Kind::Close {
            self.connection.remove_channel(frame.channel);
            return;
        }
        let (id, viewer) = {
            let mut channels = lock(&self.connection.channels);
            let Some(channel) = channels.get_mut(&frame.channel) else {
                return;
            };
            let Some(identity) = channel.viewer_id() else {
                channel.close("read_only");
                self.connection.wake.notify();
                return;
            };
            identity
        };
        let result = match (frame.kind, frame.payload.as_slice()) {
            (Kind::Data, bytes) => self.server.runtime.input_human(id, bytes),
            (Kind::Resize, &[c0, c1, r0, r1]) => self.server.runtime.viewer_resize(
                id,
                viewer,
                u16::from_le_bytes([c0, c1]),
                u16::from_le_bytes([r0, r1]),
            ),
            (Kind::Resize, _) => {
                if let Some(channel) = lock(&self.connection.channels).get_mut(&frame.channel) {
                    channel.close("invalid_resize");
                    self.connection.wake.notify();
                }
                return;
            }
            _ => return,
        };
        if let Err(error) = result {
            diagnostic(format_args!(
                "discarding {:?} for terminal {}: {error}",
                frame.kind, id.0
            ));
        }
    }
}

pub(super) fn request_id(payload: &[u8]) -> u64 {
    serde_json::from_slice::<Value>(payload)
        .ok()
        .and_then(|value| value.get("id").and_then(Value::as_u64))
        .unwrap_or(0)
}
