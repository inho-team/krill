use std::io::{self, Write};
use std::ops::Bound::{Excluded, Unbounded};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use krill_protocol::wire::{self, Frame, Kind};

use crate::editor::ConnId;
use crate::platform::{Stream, WakeReader};

use super::Server;
use super::connection::{Connection, lock};

const STALL_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Copy)]
pub(super) enum AfterReply {
    Continue,
    Close,
    Stop,
}

enum Completion {
    Reply {
        activate: Option<u32>,
        after: AfterReply,
    },
    Stream {
        channel: u32,
        kind: Kind,
        payload_len: usize,
    },
}

pub(super) struct Packet {
    bytes: Vec<u8>,
    offset: usize,
    completion: Completion,
}

impl Packet {
    pub(super) fn response(
        payload: Vec<u8>,
        activate: Option<u32>,
        after: AfterReply,
    ) -> io::Result<Self> {
        Self::new(
            &Frame {
                channel: 0,
                kind: Kind::Data,
                payload,
            },
            Completion::Reply { activate, after },
        )
    }

    fn stream(frame: &Frame) -> io::Result<Self> {
        Self::new(
            frame,
            Completion::Stream {
                channel: frame.channel,
                kind: frame.kind,
                payload_len: frame.payload.len(),
            },
        )
    }

    fn new(frame: &Frame, completion: Completion) -> io::Result<Self> {
        Ok(Self {
            bytes: wire::encode(frame).map_err(io::Error::other)?,
            offset: 0,
            completion,
        })
    }

    pub(super) fn len(&self) -> usize {
        self.bytes.len()
    }

    fn write(&mut self, socket: &mut Stream) -> io::Result<()> {
        let bytes = self
            .bytes
            .get(self.offset..)
            .ok_or(io::ErrorKind::InvalidData)?;
        let count = socket.write(bytes)?;
        if count == 0 {
            return Err(io::ErrorKind::WriteZero.into());
        }
        self.offset += count;
        Ok(())
    }
}

pub(super) fn run<'a>(
    socket: &mut Stream,
    connection: &Connection<'a>,
    server: &'a Server,
    conn: ConnId,
    mut wake: WakeReader,
) -> io::Result<()> {
    let mut writer = Writer {
        connection,
        server,
        reply: None,
        stream: None,
        last_channel: 0,
    };
    let mut stalled = None;
    while !connection.closed() {
        wake.clear();
        let git_wait = server.editor.workspace.tick(&server.editor.watcher, conn);
        match writer.step(socket) {
            Ok(Step::Progress) => stalled = None,
            Ok(Step::Done) => return Ok(()),
            Ok(Step::Idle) => {
                stalled = None;
                if !connection.closed() {
                    wake.wait_idle(git_wait.into_iter().chain(writer.chat_wait()).min())?;
                }
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                let start = stalled.get_or_insert_with(Instant::now);
                let left = STALL_TIMEOUT.saturating_sub(start.elapsed());
                if left.is_zero() {
                    return Err(io::ErrorKind::TimedOut.into());
                }
                wake.wait(socket, Some(left))?;
            }
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

enum Step {
    Progress,
    Idle,
    Done,
}

struct Writer<'a, 'b> {
    connection: &'b Connection<'a>,
    server: &'a Server,
    reply: Option<Packet>,
    stream: Option<Packet>,
    last_channel: u32,
}

impl Writer<'_, '_> {
    fn chat_wait(&self) -> Option<Duration> {
        lock(&self.connection.channels)
            .values()
            .filter_map(super::streams::Channel::chat_wait)
            .min()
    }

    fn step(&mut self, socket: &mut Stream) -> io::Result<Step> {
        self.refresh_streams();
        let partial_stream = self.stream.as_ref().is_some_and(|packet| packet.offset > 0);
        if self.reply.is_none() && !partial_stream {
            self.reply = self.connection.next_reply()?;
        }
        if self.reply.is_none() && self.stream.is_none() {
            self.prepare_stream()?;
        }
        let packet = if self.reply.is_some() {
            &mut self.reply
        } else {
            &mut self.stream
        };
        let Some(active) = packet else {
            return Ok(Step::Idle);
        };
        active.write(socket)?;
        if active.offset == active.len()
            && let Some(done) = packet.take()
        {
            return Ok(self.complete(&done));
        }
        Ok(Step::Progress)
    }

    fn refresh_streams(&mut self) {
        let mut channels = lock(&self.connection.channels);
        self.connection.apply_grants(&mut channels);
        for channel in channels.values_mut() {
            channel.discard_lagged();
        }
        if let Some(packet) = &self.stream
            && packet.offset == 0
            && let Completion::Stream { channel, kind, .. } = packet.completion
            && channels
                .get(&channel)
                .is_none_or(|source| kind == Kind::Data && source.is_closing())
        {
            self.stream = None;
        }
    }

    fn prepare_stream(&mut self) -> io::Result<()> {
        let mut channels = lock(&self.connection.channels);
        let last = self.last_channel;
        let frame = channels
            .range_mut((Excluded(last), Unbounded))
            .find_map(|(&id, channel)| channel.next(id))
            .or_else(|| {
                channels
                    .range_mut(..=last)
                    .find_map(|(&id, channel)| channel.next(id))
            });
        if let Some(frame) = frame {
            self.last_channel = frame.channel;
            self.stream = Some(Packet::stream(&frame)?);
            // A worker may have published a reply while the data frame was being prepared.
            self.reply = self.connection.next_reply()?;
        }
        Ok(())
    }

    fn complete(&self, packet: &Packet) -> Step {
        match packet.completion {
            Completion::Reply { activate, after } => {
                self.connection.replied(packet.len());
                if let Some(id) = activate
                    && let Some(channel) = lock(&self.connection.channels).get_mut(&id)
                {
                    channel.ready = true;
                }
                match after {
                    AfterReply::Continue => {}
                    AfterReply::Stop => {
                        self.server.stopping.store(true, Ordering::Release);
                        return Step::Done;
                    }
                    AfterReply::Close => return Step::Done,
                }
            }
            Completion::Stream {
                channel,
                kind: Kind::Close,
                ..
            } => self.connection.remove_channel(channel),
            Completion::Stream {
                kind: Kind::Recovery,
                ..
            } => {}
            Completion::Stream {
                channel,
                payload_len,
                ..
            } => {
                if let Some(source) = lock(&self.connection.channels).get(&channel) {
                    source.sent(payload_len);
                }
            }
        }
        Step::Progress
    }
}
