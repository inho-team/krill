use std::collections::{BTreeMap, VecDeque};
use std::io::{self, Read};
use std::net::Shutdown;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;

use krill_protocol::rpc::Response;
use krill_protocol::wire::{self, Frame, FrameReader, Kind};

use crate::platform::{Stream, Wake, WakeReader, wait_readable};
use crate::runtime::diagnostic;

use super::Server;
use super::methods::rpc_error;
use super::streams::Channel;
use super::worker::{self, request_id};
use super::writer::{self, AfterReply, Packet};

const REQUEST_BYTES: usize = 2 * wire::MAX_PAYLOAD;
const RESPONSE_BYTES: usize = 1 << 20;
const MAX_CHANNELS: usize = 64;

pub(super) fn serve(mut socket: Stream, server: &Server) {
    drop(serve_connection(&mut socket, server));
}

fn serve_connection(socket: &mut Stream, server: &Server) -> io::Result<()> {
    let mut output = socket.try_clone()?;
    socket.set_nonblocking(true)?;
    let (wake_reader, wake) = WakeReader::pair()?;
    let connection = Connection::new(wake);
    thread::scope(|scope| {
        let shared = &connection;
        let _writer = thread::Builder::new()
            .name("rpc-writer".into())
            .spawn_scoped(scope, move || {
                drop(writer::run(&mut output, shared, server, wake_reader));
                shared.close();
                drop(output.shutdown(Shutdown::Both));
            })?;
        let worker = thread::Builder::new()
            .name("rpc-worker".into())
            .spawn_scoped(scope, || worker::run(&connection, server));
        let result = worker.and_then(|_worker| read_frames(socket, &connection));
        connection.close();
        result
    })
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
    pub(super) channels: Mutex<BTreeMap<u32, Channel<'a>>>,
    requests: Mutex<Requests>,
    request_ready: Condvar,
    responses: Mutex<Responses>,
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

#[derive(Default)]
struct Grant {
    bytes: usize,
    closing: Option<&'static str>,
}

impl<'a> Connection<'a> {
    fn new(wake: Arc<Wake>) -> Self {
        Self {
            wake,
            channels: Mutex::default(),
            requests: Mutex::default(),
            request_ready: Condvar::new(),
            responses: Mutex::default(),
            grants: Mutex::default(),
            closed: AtomicBool::new(false),
        }
    }

    pub(super) fn closed(&self) -> bool {
        self.closed.load(Ordering::Acquire)
    }

    pub(super) fn close(&self) {
        // Synchronize with the worker's empty-queue check before waking it.
        let _requests = lock(&self.requests);
        self.closed.store(true, Ordering::Release);
        self.request_ready.notify_one();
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
            return self.reply(
                &Response {
                    id: request_id(&frame.payload),
                    result,
                },
                None,
                AfterReply::Continue,
            );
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
    ) -> io::Result<()> {
        let packet = Packet::response(response, activate, after)?;
        let mut responses = lock(&self.responses);
        if responses.bytes.saturating_add(packet.len()) > RESPONSE_BYTES {
            return Err(io::Error::other("RPC response queue exceeded 1 MiB"));
        }
        responses.bytes += packet.len();
        responses.packets.push_back(packet);
        self.wake.notify();
        Ok(())
    }

    pub(super) fn next_reply(&self) -> Option<Packet> {
        lock(&self.responses).packets.pop_front()
    }

    pub(super) fn replied(&self, bytes: usize) {
        lock(&self.responses).bytes -= bytes;
    }
}

fn request_charge(frame: &Frame) -> usize {
    frame.payload.len() + size_of::<Frame>()
}

pub(super) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
