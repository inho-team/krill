// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/attach.rs, Apache-2.0.

use std::io::{self, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use krill_client::attach::{Stream, StreamEvent};
use krill_client::{Client, ClientError};
use krill_protocol::api::{AttachParams, TermId, ViewerRole};

use super::Error;
use crate::platform::{self, Terminal};

const ATTACH_RETRIES: usize = 5;
const ATTACH_TIMEOUT: Duration = Duration::from_secs(5);
const POLL: Duration = Duration::from_millis(25);
const DETACH_KEY: u8 = 0x1c;
const MAX_PENDING_INPUT: usize = 64 * 1024;

enum End {
    Detached,
    Closed {
        reason: Option<String>,
        displayed_end: u64,
    },
}

pub(super) fn execute(client: Client, id: TermId, no_raw: bool) -> Result<(), Error> {
    let terminal = Terminal::open(no_raw)?;
    let client = Arc::new(client);
    let mut input = Input::default();
    let mut displayed_end = None;
    while let Some(stream) = open(&client, id, &terminal, &mut input, displayed_end)? {
        let stream = Arc::new(stream);
        let start = stream.attachment().tail_start;
        let resume = displayed_end.unwrap_or(start);
        if start > resume {
            warn_gap(start - resume, &terminal)?;
        }
        match bridge(&stream, &terminal, &mut input, resume) {
            Ok(End::Detached) => {
                terminal.restore();
                return Ok(stream.detach()?);
            }
            Ok(End::Closed {
                reason,
                displayed_end: end,
            }) => match reason.as_deref() {
                Some("lagged") if displayed_end.is_none() => displayed_end = Some(end),
                Some("eof") | None => return Ok(()),
                Some(reason) => {
                    return Err(Error::failure(format!(
                        "터미널 스트림이 끊겼습니다 ({reason})"
                    )));
                }
            },
            Err(error) => {
                terminal.restore();
                drop(stream.detach());
                return Err(error);
            }
        }
    }
    Ok(())
}

fn warn_gap(bytes: u64, terminal: &Terminal) -> Result<(), Error> {
    let newline = if terminal.raw() { "\r\n" } else { "\n" };
    write!(
        io::stderr().lock(),
        "krill: 재부착 중 터미널 출력 {bytes}바이트가 유실되었습니다{newline}"
    )?;
    Ok(())
}

fn open(
    client: &Arc<Client>,
    id: TermId,
    terminal: &Terminal,
    input: &mut Input,
    resume: Option<u64>,
) -> Result<Option<Stream>, Error> {
    for attempt in 0..=ATTACH_RETRIES {
        let Some(result) = open_attempt(Arc::clone(client), id, terminal, input, resume)? else {
            return Ok(None);
        };
        match result {
            Err(ClientError::Unavailable) if attempt < ATTACH_RETRIES => {
                if wait_retry(terminal, input)? {
                    return Ok(None);
                }
            }
            result => return Ok(Some(result?)),
        }
    }
    Ok(None)
}

fn open_attempt(
    client: Arc<Client>,
    id: TermId,
    terminal: &Terminal,
    input: &mut Input,
    resume: Option<u64>,
) -> Result<Option<Result<Stream, ClientError>>, Error> {
    if terminal.interrupted() {
        return Ok(None);
    }
    let (cols, rows) = platform::size();
    let (send, ready) = mpsc::channel();
    let deadline = Instant::now() + ATTACH_TIMEOUT;
    let _opener = thread::Builder::new()
        .name("krill-attach-open".into())
        .spawn(move || {
            let params = AttachParams {
                id,
                cols,
                rows,
                resume,
                role: ViewerRole::Desktop,
                recover: false,
            };
            drop(send.send(Stream::open_with(&client, &params, Some(ATTACH_TIMEOUT))));
        })?;
    loop {
        if terminal.interrupted() {
            return Ok(None);
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if let Some(result) = receive(&ready, input, remaining)? {
            return Ok(Some(result));
        }
        if remaining.is_zero() {
            return Err(ClientError::Timeout.into());
        }
        if input.can_read() && input.read(terminal)? {
            return Ok(None);
        }
    }
}

fn wait_retry(terminal: &Terminal, input: &mut Input) -> Result<bool, Error> {
    let deadline = Instant::now() + Duration::from_secs(1);
    while Instant::now() < deadline {
        if terminal.interrupted() {
            return Ok(true);
        }
        if input.can_read() {
            if input.read(terminal)? {
                return Ok(true);
            }
        } else {
            thread::sleep(POLL.min(deadline.saturating_duration_since(Instant::now())));
        }
    }
    Ok(false)
}

fn bridge(
    stream: &Arc<Stream>,
    terminal: &Terminal,
    input: &mut Input,
    resume: u64,
) -> Result<End, Error> {
    let mut send_open = input.flush(stream)?;
    let output = Output::start(Arc::clone(stream), resume)?;
    loop {
        if terminal.interrupted() {
            return Ok(End::Detached);
        }
        if let Some(result) = receive(&output.done, input, POLL)? {
            return result;
        }
        if send_open && terminal.resized() {
            let (cols, rows) = platform::size();
            send_open = sent(stream.resize(cols, rows))?;
        }
        if input.can_read() {
            let detach = input.read(terminal)?;
            if send_open {
                send_open = input.flush(stream)?;
            }
            if detach {
                return Ok(End::Detached);
            }
        }
    }
}

fn receive<T>(ready: &Receiver<T>, input: &Input, limit: Duration) -> Result<Option<T>, Error> {
    let wait = if input.can_read() {
        Duration::ZERO
    } else {
        POLL.min(limit)
    };
    match ready.recv_timeout(wait) {
        Ok(result) => Ok(Some(result)),
        Err(RecvTimeoutError::Timeout) => Ok(None),
        Err(RecvTimeoutError::Disconnected) => {
            Err(Error::failure("터미널 스트림 작업이 중단되었습니다"))
        }
    }
}

#[derive(Default)]
struct Input {
    pending: Vec<u8>,
    eof: bool,
}

impl Input {
    fn can_read(&self) -> bool {
        !self.eof && self.pending.len() < MAX_PENDING_INPUT
    }

    fn read(&mut self, terminal: &Terminal) -> Result<bool, Error> {
        let mut bytes = [0; 4096];
        let limit = (MAX_PENDING_INPUT - self.pending.len()).min(bytes.len());
        let buffer = bytes.get_mut(..limit).ok_or_else(invalid_length)?;
        match Terminal::read(buffer)? {
            None => Ok(false),
            Some(0) => {
                self.eof = true;
                Ok(terminal.raw())
            }
            Some(count) => {
                let chunk = buffer.get(..count).ok_or_else(invalid_length)?;
                let key = chunk.iter().position(|&byte| byte == DETACH_KEY);
                let prefix = chunk
                    .get(..key.unwrap_or(count))
                    .ok_or_else(invalid_length)?;
                self.pending.extend_from_slice(prefix);
                Ok(key.is_some())
            }
        }
    }

    fn flush(&mut self, stream: &Stream) -> Result<bool, Error> {
        if self.pending.is_empty() {
            return Ok(true);
        }
        if sent(stream.write_input(&self.pending))? {
            self.pending.clear();
            Ok(true)
        } else {
            Ok(false)
        }
    }
}

fn invalid_length() -> Error {
    Error::failure("입력 길이가 올바르지 않습니다")
}

fn sent(result: Result<(), ClientError>) -> Result<bool, Error> {
    match result {
        Ok(()) => Ok(true),
        // Keep unsent bytes until the output side reports why the channel closed.
        Err(ClientError::Protocol(ref message)) if message == "stream channel is closed" => {
            Ok(false)
        }
        Err(error) => Err(error.into()),
    }
}

struct Output {
    done: Receiver<Result<End, Error>>,
    active: Arc<AtomicBool>,
}

impl Output {
    fn start(stream: Arc<Stream>, resume: u64) -> Result<Self, Error> {
        let (send, done) = mpsc::channel();
        let active = Arc::new(AtomicBool::new(true));
        let writing = Arc::clone(&active);
        let _output = thread::Builder::new()
            .name("krill-terminal-output".into())
            .spawn(move || {
                drop(send.send(read_output(&stream, resume, &writing)));
            })?;
        Ok(Self { done, active })
    }
}

impl Drop for Output {
    fn drop(&mut self) {
        // The output thread checks this while holding stdout, before the emulator reset.
        self.active.store(false, Ordering::Release);
    }
}

fn read_output(stream: &Stream, mut displayed_end: u64, active: &AtomicBool) -> Result<End, Error> {
    let attachment = stream.attachment();
    // Replay has queries removed, so its length says nothing about raw offsets.
    // The daemon already started it at the resume offset, and live output begins at `live_start`.
    let mut replay_left = attachment.replay_bytes;
    let mut cursor = attachment.live_start;
    if replay_left == 0 {
        displayed_end = displayed_end.max(cursor);
    }
    loop {
        let bytes = match stream.read()? {
            StreamEvent::Output(bytes) => bytes,
            StreamEvent::Closed { reason } => {
                return Ok(End::Closed {
                    reason,
                    displayed_end,
                });
            }
        };
        let len = bytes.len() as u64;
        let skip = if replay_left > 0 {
            replay_left = replay_left.saturating_sub(len);
            0
        } else {
            let skip = displayed_end.saturating_sub(cursor).min(len);
            cursor = cursor
                .checked_add(len)
                .ok_or_else(|| Error::failure("터미널 출력 위치가 범위를 벗어났습니다"))?;
            skip
        };
        let mut out = io::stdout().lock();
        if !active.load(Ordering::Acquire) {
            return Ok(End::Detached);
        }
        let skip = usize::try_from(skip).map_err(|_| invalid_length())?;
        let new = bytes.get(skip..).ok_or_else(invalid_length)?;
        if !new.is_empty() {
            out.write_all(new)?;
            out.flush()?;
            if replay_left == 0 {
                displayed_end = cursor;
            }
        }
    }
}
