use std::collections::BTreeMap;
use std::io::{self, Read, Write};
use std::net::Shutdown;
use std::sync::atomic::Ordering;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender, TryRecvError};
use std::thread;
use std::time::Duration;

use krill_protocol::api;
use krill_protocol::hello::{self, Hello};
use krill_protocol::rpc::{Request, Response};
use krill_protocol::wire::{self, Frame, FrameReader, Kind};

use crate::platform::Stream;

use super::Server;
use super::methods::{self, Reply, rpc_error};
use super::streams::Channel;

const STREAM_POLL: Duration = Duration::from_millis(5);
const WRITE_TIMEOUT: Duration = Duration::from_secs(2);

pub(super) fn serve(mut socket: Stream, server: &Server) {
    let Ok(mut output) = socket.try_clone() else {
        return;
    };
    if output.set_write_timeout(Some(WRITE_TIMEOUT)).is_err() {
        return;
    }
    let (tx, rx) = mpsc::sync_channel(1);
    thread::scope(|scope| {
        let writer = thread::Builder::new()
            .name("rpc-writer".into())
            .spawn_scoped(scope, move || {
                drop(Writer::new(server).run(&mut output, &rx));
                drop(output.shutdown(Shutdown::Both));
            });
        if let Ok(writer) = writer {
            drop(read_frames(&mut socket, &tx));
            drop(tx);
            drop(writer.join());
        }
    });
}

fn read_frames(socket: &mut Stream, tx: &SyncSender<Frame>) -> io::Result<()> {
    let mut reader = FrameReader::new();
    let mut bytes = [0; 8192];
    loop {
        let count = match socket.read(&mut bytes) {
            Ok(0) => return Ok(()),
            Ok(count) => count,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        };
        reader.push(bytes.get(..count).ok_or(io::ErrorKind::InvalidData)?);
        while let Some(frame) = reader.next().map_err(io::Error::other)? {
            if tx.send(frame).is_err() {
                return Ok(());
            }
        }
    }
}

struct Writer<'a> {
    server: &'a Server,
    channels: BTreeMap<u32, Channel<'a>>,
    next_channel: u32,
    greeted: bool,
}

impl<'a> Writer<'a> {
    fn new(server: &'a Server) -> Self {
        Self {
            server,
            channels: BTreeMap::new(),
            next_channel: 1,
            greeted: false,
        }
    }

    fn run(&mut self, socket: &mut Stream, rx: &Receiver<Frame>) -> io::Result<()> {
        let mut busy = false;
        loop {
            let keep = match self.receive(rx, busy) {
                Ok(frame) => self.handle(socket, &frame)?,
                Err(RecvTimeoutError::Disconnected) => false,
                Err(RecvTimeoutError::Timeout) => true,
            };
            if !keep {
                return Ok(());
            }
            busy = self.pump(socket)?;
        }
    }

    fn receive(&self, rx: &Receiver<Frame>, busy: bool) -> Result<Frame, RecvTimeoutError> {
        if busy {
            rx.try_recv().map_err(|error| match error {
                TryRecvError::Empty => RecvTimeoutError::Timeout,
                TryRecvError::Disconnected => RecvTimeoutError::Disconnected,
            })
        } else if self.channels.is_empty() {
            rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
        } else {
            rx.recv_timeout(STREAM_POLL)
        }
    }

    fn handle(&mut self, socket: &mut Stream, frame: &Frame) -> io::Result<bool> {
        if frame.channel != 0 {
            if let Some(channel) = self.channels.get_mut(&frame.channel)
                && !channel.receive(frame)
            {
                let _closed = self.channels.remove(&frame.channel);
            }
            return Ok(true);
        }
        if frame.kind != Kind::Data {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let request: Request = serde_json::from_slice(&frame.payload)?;
        let id = request.id;
        if !self.greeted {
            return self.hello(socket, request);
        }
        let reply = methods::dispatch(self.server, request, self.next_channel);
        let Reply {
            result,
            channel,
            stop,
        } = reply;
        write_response(socket, &Response { id, result })?;
        if let Some(channel) = channel {
            let _previous = self.channels.insert(self.next_channel, channel);
            self.next_channel = self.next_channel.checked_add(1).unwrap_or(0);
        }
        if stop {
            self.server.stopping.store(true, Ordering::Release);
        }
        Ok(!stop)
    }

    fn hello(&mut self, socket: &mut Stream, request: Request) -> io::Result<bool> {
        let mut keep = true;
        let result = if request.method == api::HELLO {
            let server = Hello {
                protocol: hello::PROTOCOL,
                build_id: self.server.build_id.clone(),
                methods: api::METHODS.iter().map(|name| (*name).to_owned()).collect(),
            };
            match serde_json::from_value::<Hello>(request.params) {
                Ok(client) if hello::check(&client, &server).is_ok() => {
                    self.greeted = true;
                    methods::value(server)
                }
                Ok(_) => {
                    keep = false;
                    Err(rpc_error(-32000, "protocol_mismatch"))
                }
                Err(error) => Err(rpc_error(-32602, error.to_string())),
            }
        } else {
            Err(rpc_error(-32000, "hello_required"))
        };
        write_response(
            socket,
            &Response {
                id: request.id,
                result,
            },
        )?;
        Ok(keep)
    }

    fn pump(&mut self, socket: &mut Stream) -> io::Result<bool> {
        let mut sent = false;
        let mut ended = Vec::new();
        for (&id, channel) in &mut self.channels {
            let Some(frame) = channel.next(id) else {
                continue;
            };
            if frame.kind == Kind::Close {
                ended.push(id);
            }
            write_frame(socket, &frame)?;
            channel.sent(&frame);
            sent = true;
        }
        for id in ended {
            let _closed = self.channels.remove(&id);
        }
        Ok(sent)
    }
}

fn write_response(socket: &mut Stream, response: &Response) -> io::Result<()> {
    let mut payload = serde_json::to_vec(response)?;
    if payload.len() > wire::MAX_PAYLOAD {
        payload = serde_json::to_vec(&Response {
            id: response.id,
            result: Err(rpc_error(-32003, "response_too_large")),
        })?;
    }
    write_frame(
        socket,
        &Frame {
            channel: 0,
            kind: Kind::Data,
            payload,
        },
    )
}

fn write_frame(socket: &mut Stream, frame: &Frame) -> io::Result<()> {
    socket.write_all(&wire::encode(frame).map_err(io::Error::other)?)
}
