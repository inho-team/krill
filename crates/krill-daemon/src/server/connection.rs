use std::collections::{BTreeMap, VecDeque};
use std::io::{self, Read};
use std::net::Shutdown;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;

use krill_protocol::errors;
use krill_protocol::rpc::{Response, RpcError};
use krill_protocol::wire::{self, Frame, FrameReader, Kind};

use crate::editor::{ConnId, Peer};
use crate::platform::{Stream, Wake, WakeReader, wait_readable};
use crate::runtime::diagnostic;

use super::deferred::ReplySink;
use super::methods::rpc_error;
use super::streams::Channel;
use super::worker::{self, request_id};
use super::writer::{self, AfterReply, Packet};
use super::{ConnectionOrigin, Server};

const REQUEST_BYTES: usize = 2 * wire::MAX_PAYLOAD;
pub(super) const RESPONSE_BYTES: usize = 1 << 20;
const MAX_CHANNELS: usize = 64;

pub(super) fn serve(mut socket: Stream, server: &Server, origin: ConnectionOrigin) {
    drop(serve_connection(&mut socket, server, origin));
}

fn serve_connection(
    socket: &mut Stream,
    server: &Server,
    origin: ConnectionOrigin,
) -> io::Result<()> {
    let mut output = socket.try_clone()?;
    socket.set_nonblocking(true)?;
    let (wake_reader, wake) = WakeReader::pair()?;
    let connection = Connection::new(wake);
    let conn = ConnId(server.next_conn.fetch_add(1, Ordering::Relaxed));
    let peer = Peer { conn, origin };
    let result = thread::scope(|scope| {
        let shared = &connection;
        let _writer = thread::Builder::new()
            .name("rpc-writer".into())
            .spawn_scoped(scope, move || {
                drop(writer::run(&mut output, shared, server, conn, wake_reader));
                shared.close();
                drop(output.shutdown(Shutdown::Both));
            })?;
        let worker = thread::Builder::new()
            .name("rpc-worker".into())
            .spawn_scoped(scope, || worker::run(&connection, server, peer));
        let result = worker.and_then(|_worker| read_frames(socket, &connection));
        connection.close();
        result
    });
    server.editor.disconnected(conn);
    #[cfg(unix)]
    server.lsp.conn_closed(conn);
    result
}

fn read_frames(socket: &mut Stream, connection: &Connection<'_>) -> io::Result<()> {
    let mut reader = FrameReader::new();
    let mut bytes = [0; 8192];
    while !connection.closed() {
        let count = match socket.read(&mut bytes) {
            Ok(0) => return Ok(()),
            Ok(count) => count,
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                wait_readable(socket)?;
                continue;
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        };
        reader.push(bytes.get(..count).ok_or(io::ErrorKind::InvalidData)?);
        while let Some(frame) = reader.next().map_err(io::Error::other)? {
            connection.receive(frame)?;
        }
    }
    Ok(())
}

pub(super) struct Connection<'a> {
    pub(super) wake: Arc<Wake>,
    pub(super) sink: Arc<ReplySink>,
    pub(super) channels: Mutex<BTreeMap<u32, Channel<'a>>>,
    requests: Mutex<Requests>,
    request_ready: Condvar,
    responses: Mutex<Responses>,
    response_drained: Condvar,
    grants: Mutex<BTreeMap<u32, Grant>>,
    closed: AtomicBool,
}

#[derive(Default)]
struct Requests {
    frames: VecDeque<Frame>,
    bytes: usize,
}

#[derive(Default)]
struct Responses {
    packets: VecDeque<Packet>,
    bytes: usize,
}

impl Responses {
    fn push(&mut self, packet: Packet) {
        self.bytes += packet.len();
        self.packets.push_back(packet);
    }
}

#[derive(Default)]
struct Grant {
    bytes: usize,
    closing: Option<&'static str>,
}

impl<'a> Connection<'a> {
    fn new(wake: Arc<Wake>) -> Self {
        Self {
            sink: ReplySink::new(Arc::downgrade(&wake)),
            wake,
            channels: Mutex::default(),
            requests: Mutex::default(),
            request_ready: Condvar::new(),
            responses: Mutex::default(),
            response_drained: Condvar::new(),
            grants: Mutex::default(),
            closed: AtomicBool::new(false),
        }
    }

    pub(super) fn closed(&self) -> bool {
        self.closed.load(Ordering::Acquire)
    }

    pub(super) fn close(&self) {
        // Synchronize with both queue predicates before waking the worker.
        let _requests = lock(&self.requests);
        let _responses = lock(&self.responses);
        self.closed.store(true, Ordering::Release);
        self.sink.close();
        self.request_ready.notify_one();
        self.response_drained.notify_one();
        self.wake.notify();
    }

    pub(super) fn allocate_channel(&self, id: u32) -> Option<u32> {
        (id != 0 && lock(&self.channels).len() < MAX_CHANNELS).then_some(id)
    }

    pub(super) fn insert_channel(&self, id: u32, channel: Channel<'a>) {
        let _previous = lock(&self.channels).insert(id, channel);
        let _grant = lock(&self.grants).insert(id, Grant::default());
    }

    pub(super) fn remove_channel(&self, id: u32) {
        let _removed = lock(&self.channels).remove(&id);
        let _grant = lock(&self.grants).remove(&id);
        self.wake.notify();
    }

    fn receive(&self, frame: Frame) -> io::Result<()> {
        if frame.channel == 0 && frame.kind != Kind::Data {
            diagnostic(format_args!(
                "ignoring {:?} on RPC channel zero",
                frame.kind
            ));
            return Ok(());
        }
        if frame.kind == Kind::Credit {
            self.grant(&frame);
            return Ok(());
        }
        let mut requests = lock(&self.requests);
        let charge = request_charge(&frame);
        if requests.bytes + charge <= REQUEST_BYTES {
            requests.bytes += charge;
            requests.frames.push_back(frame);
            self.request_ready.notify_one();
            return Ok(());
        }
        drop(requests);
        self.reject(&frame)
    }

    fn reject(&self, frame: &Frame) -> io::Result<()> {
        if frame.channel == 0 {
            let result = Err(rpc_error(-32005, "too_many"));
            let packet = bounded_packet(
                &Response {
                    id: request_id(&frame.payload),
                    result,
                },
                None,
                AfterReply::Continue,
                RESPONSE_BYTES,
            )?;
            // The reader must remain free to process stream credits and disconnects.
            let mut responses = lock(&self.responses);
            if responses.bytes + packet.len() > RESPONSE_BYTES {
                return Err(io::Error::other("RPC overload response queue is full"));
            }
            responses.push(packet);
            self.wake.notify();
            return Ok(());
        }
        if let Some(grant) = lock(&self.grants).get_mut(&frame.channel) {
            grant.closing = Some("lagged");
            self.wake.notify();
        }
        Ok(())
    }

    fn grant(&self, frame: &Frame) {
        if let Some(grant) = lock(&self.grants).get_mut(&frame.channel) {
            match frame.payload.as_slice().try_into() {
                Ok(bytes) => {
                    grant.bytes = grant
                        .bytes
                        .saturating_add(u32::from_le_bytes(bytes) as usize);
                }
                Err(_) => grant.closing = Some("invalid_credit"),
            }
            self.wake.notify();
        }
    }

    pub(super) fn apply_grants(&self, channels: &mut BTreeMap<u32, Channel<'a>>) {
        let changed: Vec<_> = lock(&self.grants)
            .iter_mut()
            .filter(|(_, grant)| grant.bytes != 0 || grant.closing.is_some())
            .map(|(&id, grant)| (id, std::mem::take(grant)))
            .collect();
        for (id, grant) in changed {
            let Some(channel) = channels.get_mut(&id) else {
                continue;
            };
            channel.add_credit(grant.bytes);
            if let Some(reason) = grant.closing {
                channel.close(reason);
            }
        }
    }

    pub(super) fn next_request(&self) -> Option<Frame> {
        // Leave pipelined requests queued while a large reply is still in flight.
        drop(self.wait_for_response_room(RESPONSE_BYTES - 1));
        let mut requests = self
            .request_ready
            .wait_while(lock(&self.requests), |requests| {
                requests.frames.is_empty() && !self.closed()
            })
            .unwrap_or_else(PoisonError::into_inner);
        if self.closed() {
            return None;
        }
        let frame = requests.frames.pop_front()?;
        requests.bytes -= request_charge(&frame);
        Some(frame)
    }

    pub(super) fn reply(
        &self,
        response: &Response,
        activate: Option<u32>,
        after: AfterReply,
        limit: usize,
    ) -> io::Result<()> {
        let packet = bounded_packet(response, activate, after, limit)?;
        let room = if packet.len() > RESPONSE_BYTES {
            RESPONSE_BYTES
        } else {
            RESPONSE_BYTES - packet.len()
        };
        let mut responses = self.wait_for_response_room(room);
        if self.closed() {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        responses.push(packet);
        self.wake.notify();
        Ok(())
    }

    fn wait_for_response_room(&self, max_pending: usize) -> MutexGuard<'_, Responses> {
        self.response_drained
            .wait_while(lock(&self.responses), |responses| {
                responses.bytes > max_pending && !self.closed()
            })
            .unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn next_reply(&self) -> io::Result<Option<Packet>> {
        let mut responses = lock(&self.responses);
        if let Some(packet) = responses.packets.pop_front() {
            return Ok(Some(packet));
        }
        let Some(response) = self.sink.next() else {
            return Ok(None);
        };
        let packet = bounded_packet(&response, None, AfterReply::Continue, RESPONSE_BYTES)?;
        responses.bytes += packet.len();
        Ok(Some(packet))
    }

    pub(super) fn replied(&self, bytes: usize) {
        lock(&self.responses).bytes -= bytes;
        self.response_drained.notify_one();
    }
}

/// Builds a reply packet, replacing a response larger than the queue budget with an error.
///
/// Closing the connection would hide the cause, so the caller gets `response_too_large`
/// and can ask for a narrower range.
fn bounded_packet(
    response: &Response,
    activate: Option<u32>,
    after: AfterReply,
    limit: usize,
) -> io::Result<Packet> {
    let payload = serde_json::to_vec(response)?;
    let size = if limit == wire::MAX_PAYLOAD {
        payload.len()
    } else {
        payload.len() + wire::HEADER
    };
    if size <= limit {
        return Packet::response(payload, activate, after);
    }
    Packet::response(
        serde_json::to_vec(&oversized_response(response.id, size, limit))?,
        // The client never learns the channel ID, so do not activate it.
        None,
        after,
    )
}

pub(super) fn oversized_response(id: u64, size: usize, limit: usize) -> Response {
    let error = RpcError {
        code: -32000,
        message: errors::RESPONSE_TOO_LARGE.into(),
        data: Some(serde_json::json!({
            "detail": format!("응답이 {size} 바이트로 상한 {limit} 바이트를 넘었습니다"),
            "next": "범위를 좁혀 다시 요청하세요",
        })),
    };
    Response {
        id,
        result: Err(error),
    }
}

fn request_charge(frame: &Frame) -> usize {
    frame.payload.len() + size_of::<Frame>()
}

pub(super) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use krill_protocol::rpc::Response;
    use serde_json::Value;

    use super::{AfterReply, Packet, RESPONSE_BYTES, bounded_packet};
    use krill_protocol::wire::MAX_PAYLOAD;

    fn response(bytes: usize) -> Response {
        Response {
            id: 7,
            result: Ok(Value::String("x".repeat(bytes))),
        }
    }

    #[test]
    fn small_response_is_kept() {
        let small = response(1024);
        let packet = bounded_packet(&small, None, AfterReply::Continue, RESPONSE_BYTES).unwrap();
        let plain = Packet::response(
            serde_json::to_vec(&small).unwrap(),
            None,
            AfterReply::Continue,
        )
        .unwrap();
        assert_eq!(packet.len(), plain.len());
    }

    #[test]
    fn oversized_response_becomes_bounded_error() {
        let large = response(RESPONSE_BYTES + 1);
        let packet = bounded_packet(&large, Some(3), AfterReply::Continue, RESPONSE_BYTES).unwrap();
        assert!(packet.len() < 1024);
    }

    #[test]
    fn text_reply_above_one_mib_is_admitted() {
        let large = response(3 << 20);
        let packet = bounded_packet(&large, None, AfterReply::Continue, MAX_PAYLOAD).unwrap();
        assert!(packet.len() > 3 << 20);
    }

    #[test]
    fn reply_exceeding_wire_budget_returns_a_small_error() {
        let large = response(MAX_PAYLOAD);
        let packet = bounded_packet(&large, None, AfterReply::Continue, MAX_PAYLOAD).unwrap();
        assert!(packet.len() < 1024);
    }
}
