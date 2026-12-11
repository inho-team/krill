use std::collections::HashMap;
use std::io::{self, ErrorKind, Read, Write};
use std::net::Shutdown;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use krill_protocol::rpc::{Request, Response};
use krill_protocol::wire::{self, Frame, FrameReader, Kind, WINDOW};
use serde::Serialize;
use serde_json::Value;

use crate::ClientError;
use crate::platform::Socket;

mod channel;

pub(crate) use channel::Channel;
pub(crate) use channel::ChannelEvent;

const WRITE_TIMEOUT: Duration = Duration::from_secs(5);

type Reply = (Value, Option<Inbox>);
type State = Mutex<Routes>;

pub(crate) struct Connection {
    writer: Mutex<Socket>,
    routes: Arc<State>,
    reader: Option<JoinHandle<()>>,
    next_id: AtomicU64,
}

pub(crate) struct Inbox {
    id: u32,
    frames: Receiver<Frame>,
}

struct Pending {
    reply: Sender<Result<Reply, ClientError>>,
    opens_channel: bool,
}

struct Route {
    frames: Sender<Frame>,
    credit: usize,
}

#[derive(Default)]
struct Routes {
    pending: HashMap<u64, Pending>,
    channels: HashMap<u32, Route>,
    failure: Option<Failure>,
}

enum Failure {
    Io(io::Error),
    Protocol(String),
    Exited,
}

impl Failure {
    fn socket(error: io::Error) -> Self {
        match error.kind() {
            ErrorKind::BrokenPipe
            | ErrorKind::ConnectionAborted
            | ErrorKind::ConnectionReset
            | ErrorKind::NotConnected => Self::Exited,
            _ => Self::Io(error),
        }
    }

    fn error(&self) -> ClientError {
        match self {
            Self::Io(error) => ClientError::Io(error.raw_os_error().map_or_else(
                || io::Error::new(error.kind(), error.to_string()),
                io::Error::from_raw_os_error,
            )),
            Self::Protocol(message) => ClientError::Protocol(message.clone()),
            Self::Exited => ClientError::DaemonExited,
        }
    }
}

impl Connection {
    pub(crate) fn new(socket: Socket) -> Result<Arc<Self>, ClientError> {
        socket.set_write_timeout(Some(WRITE_TIMEOUT))?;
        let mut input = socket.try_clone()?;
        let routes = Arc::new(State::default());
        let reader_routes = Arc::clone(&routes);
        let reader = thread::Builder::new()
            .name("krill-client-reader".into())
            .spawn(move || {
                let failure = read_loop(&mut input, &reader_routes);
                lock(&reader_routes).finish(failure);
                drop(input.shutdown(Shutdown::Both));
            })?;
        Ok(Arc::new(Self {
            writer: Mutex::new(socket),
            routes,
            reader: Some(reader),
            next_id: AtomicU64::new(1),
        }))
    }

    pub(crate) fn call<P: Serialize>(
        self: &Arc<Self>,
        method: &str,
        params: &P,
        timeout: Option<Duration>,
        opens_channel: bool,
    ) -> Result<Reply, ClientError> {
        self.call_json(
            method.into(),
            serde_json::to_value(params)?,
            timeout,
            opens_channel,
        )
    }

    pub(crate) fn call_json(
        self: &Arc<Self>,
        method: String,
        params: Value,
        timeout: Option<Duration>,
        opens_channel: bool,
    ) -> Result<Reply, ClientError> {
        let id = self
            .next_id
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |id| id.checked_add(1))
            .map_err(|_| ClientError::Protocol("request identifiers exhausted".into()))?;
        let request = Request { id, method, params };
        let (reply, response) = mpsc::channel();
        let payload = serde_json::to_vec(&request)?;
        {
            let mut routes = lock(&self.routes);
            routes.check()?;
            let _old = routes.pending.insert(
                id,
                Pending {
                    reply,
                    opens_channel,
                },
            );
        }

        let started = Instant::now();
        let result = self
            .send(0, Kind::Data, payload)
            .and_then(|()| match timeout {
                Some(timeout) => response
                    .recv_timeout(timeout.saturating_sub(started.elapsed()))
                    .map_err(|error| match error {
                        RecvTimeoutError::Timeout => ClientError::Timeout,
                        RecvTimeoutError::Disconnected => self.disconnected(),
                    })?,
                None => response.recv().map_err(|_| self.disconnected())?,
            });
        if result.is_err() {
            let _removed = lock(&self.routes).pending.remove(&id);
            if let Ok(Ok((_, Some(inbox)))) = response.try_recv() {
                drop(Channel::new(Arc::clone(self), inbox));
            }
        }
        result
    }

    fn send(&self, channel: u32, kind: Kind, payload: Vec<u8>) -> Result<(), ClientError> {
        let bytes = wire::encode(&Frame {
            channel,
            kind,
            payload,
        })
        .map_err(|error| ClientError::Protocol(error.to_string()))?;
        let mut writer = lock(&self.writer);
        lock(&self.routes).check()?;
        if let Err(error) = writer.write_all(&bytes) {
            lock(&self.routes).finish(Failure::socket(error));
            drop(writer.shutdown(Shutdown::Both));
            return Err(self.disconnected());
        }
        Ok(())
    }

    fn disconnected(&self) -> ClientError {
        lock(&self.routes)
            .failure
            .as_ref()
            .map_or(ClientError::DaemonExited, Failure::error)
    }

    pub(crate) fn close(&self) {
        lock(&self.routes).finish(Failure::Exited);
        drop(lock(&self.writer).shutdown(Shutdown::Both));
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        let socket = self
            .writer
            .get_mut()
            .unwrap_or_else(PoisonError::into_inner);
        drop(socket.shutdown(Shutdown::Both));
        if let Some(reader) = self.reader.take() {
            drop(reader.join());
        }
    }
}

impl Routes {
    fn check(&self) -> Result<(), ClientError> {
        self.failure
            .as_ref()
            .map_or(Ok(()), |failure| Err(failure.error()))
    }

    fn finish(&mut self, failure: Failure) {
        if self.failure.is_none() {
            self.failure = Some(failure);
            self.pending.clear();
            self.channels.clear();
        }
    }

    fn dispatch(&mut self, frame: Frame) -> Result<(), Failure> {
        if self.failure.is_some() {
            return Err(Failure::Exited);
        }
        if frame.channel == 0 {
            return self.dispatch_reply(&frame);
        }

        match frame.kind {
            Kind::Data if frame.payload.is_empty() => {}
            Kind::Data | Kind::Recovery => {
                if let Some(route) = self.channels.get_mut(&frame.channel) {
                    route.credit = route
                        .credit
                        .checked_sub(frame.payload.len())
                        .ok_or_else(|| Failure::Protocol("daemon exceeded stream credit".into()))?;
                    drop(route.frames.send(frame));
                }
            }
            Kind::Close => {
                if let Some(route) = self.channels.remove(&frame.channel) {
                    drop(route.frames.send(frame));
                }
            }
            _ => {
                return Err(Failure::Protocol(
                    "unexpected frame on stream channel".into(),
                ));
            }
        }
        Ok(())
    }

    fn dispatch_reply(&mut self, frame: &Frame) -> Result<(), Failure> {
        if frame.kind != Kind::Data {
            return Err(Failure::Protocol("unexpected frame on RPC channel".into()));
        }
        let response: Response = serde_json::from_slice(&frame.payload)
            .map_err(|error| Failure::Protocol(error.to_string()))?;
        if let Some(pending) = self.pending.remove(&response.id) {
            let result = response
                .result
                .map_err(ClientError::from)
                .and_then(|value| self.reply(value, pending.opens_channel));
            drop(pending.reply.send(result));
        }
        Ok(())
    }

    fn reply(&mut self, value: Value, opens_channel: bool) -> Result<Reply, ClientError> {
        let inbox = if opens_channel {
            Some(self.open(&value)?)
        } else {
            None
        };
        Ok((value, inbox))
    }

    fn open(&mut self, value: &Value) -> Result<Inbox, ClientError> {
        let id = value
            .get("channel")
            .and_then(Value::as_u64)
            .and_then(|id| u32::try_from(id).ok())
            .filter(|id| *id != 0)
            .ok_or_else(|| ClientError::Protocol("invalid stream channel identifier".into()))?;
        if self.channels.contains_key(&id) {
            return Err(ClientError::Protocol(
                "duplicate stream channel identifier".into(),
            ));
        }
        // Register before waking the caller because replay may already be in the socket.
        let (frames, inbox) = mpsc::channel();
        let _old = self.channels.insert(
            id,
            Route {
                frames,
                credit: WINDOW,
            },
        );
        Ok(Inbox { id, frames: inbox })
    }
}

fn read_loop(socket: &mut Socket, routes: &State) -> Failure {
    let mut reader = FrameReader::new();
    let mut buffer = [0; 16 * 1024];
    loop {
        let count = match socket.read(&mut buffer) {
            Ok(0) => return Failure::Exited,
            Ok(count) => count,
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(error) => return Failure::socket(error),
        };
        let Some(bytes) = buffer.get(..count) else {
            return Failure::Protocol("socket returned an invalid read length".into());
        };
        reader.push(bytes);
        if let Err(failure) = dispatch_frames(&mut reader, routes) {
            return failure;
        }
    }
}

fn dispatch_frames(reader: &mut FrameReader, routes: &State) -> Result<(), Failure> {
    while let Some(frame) = reader
        .next()
        .map_err(|error| Failure::Protocol(error.to_string()))?
    {
        lock(routes).dispatch(frame)?;
    }
    Ok(())
}

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
