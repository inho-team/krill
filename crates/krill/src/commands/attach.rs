// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/attach.rs, Apache-2.0.

use std::io::{self, Write};
use std::sync::Arc;
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::thread;
use std::time::Duration;

use krill_client::attach::{Stream, StreamEvent};
use krill_client::{Client, ClientError};
use krill_protocol::api::TermId;

use super::Error;
use crate::platform::{self, Terminal};

const ATTACH_RETRIES: usize = 5;
const OUTPUT_POLL: Duration = Duration::from_millis(25);
const DETACH_KEY: u8 = 0x1c;
const INTERRUPT_KEY: u8 = 0x03;

enum End {
    Detached,
    Closed(Option<String>),
}

pub(super) fn execute(client: &Client, id: TermId, no_raw: bool) -> Result<(), Error> {
    let mut stdin_open = true;
    for reattach in [false, true] {
        let stream = Arc::new(open(client, id)?);
        let result = {
            let terminal = Terminal::open(no_raw)?;
            bridge(&stream, &terminal, &mut stdin_open)
        };
        match result {
            Ok(End::Detached) => return Ok(stream.detach()?),
            Ok(End::Closed(reason)) => match reason.as_deref() {
                Some("lagged") if !reattach => {}
                Some("eof") | None => return Ok(()),
                Some(reason) => {
                    return Err(Error::failure(format!(
                        "터미널 스트림이 끊겼습니다 ({reason})"
                    )));
                }
            },
            Err(error) => {
                drop(stream.detach());
                return Err(error);
            }
        }
    }
    Ok(())
}

fn open(client: &Client, id: TermId) -> Result<Stream, ClientError> {
    for _ in 0..ATTACH_RETRIES {
        let (cols, rows) = platform::size();
        match Stream::open(client, id, cols, rows) {
            Err(ClientError::Unavailable) => thread::sleep(Duration::from_secs(1)),
            result => return result,
        }
    }
    let (cols, rows) = platform::size();
    Stream::open(client, id, cols, rows)
}

fn bridge(stream: &Arc<Stream>, terminal: &Terminal, stdin_open: &mut bool) -> Result<End, Error> {
    let output = start_output(Arc::clone(stream))?;
    let mut send_open = true;
    let mut bytes = [0; 4096];
    loop {
        if terminal.interrupted() {
            return Ok(End::Detached);
        }
        match output.try_recv() {
            Ok(result) => return result,
            Err(TryRecvError::Disconnected) => return Err(output_disconnected()),
            Err(TryRecvError::Empty) => {}
        }
        if send_open && terminal.resized() {
            let (cols, rows) = platform::size();
            send_open = sent(stream.resize(cols, rows))?;
        }
        if *stdin_open && send_open {
            if input(stream, terminal, stdin_open, &mut bytes, &mut send_open)? {
                return Ok(End::Detached);
            }
        } else {
            match output.recv_timeout(OUTPUT_POLL) {
                Ok(result) => return result,
                Err(mpsc::RecvTimeoutError::Disconnected) => return Err(output_disconnected()),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
    }
}

fn input(
    stream: &Stream,
    terminal: &Terminal,
    stdin_open: &mut bool,
    bytes: &mut [u8],
    send_open: &mut bool,
) -> Result<bool, Error> {
    match Terminal::read(bytes)? {
        None => Ok(false),
        Some(0) => {
            *stdin_open = false;
            Ok(terminal.raw())
        }
        Some(count) => {
            let chunk = bytes
                .get(..count)
                .ok_or_else(|| Error::failure("입력 길이가 올바르지 않습니다"))?;
            let key = chunk
                .iter()
                .position(|&byte| byte == DETACH_KEY || (terminal.raw() && byte == INTERRUPT_KEY));
            let prefix = chunk.get(..key.unwrap_or(count)).unwrap_or_default();
            if !prefix.is_empty() {
                *send_open = sent(stream.write_input(prefix))?;
            }
            Ok(key.is_some())
        }
    }
}

fn sent(result: Result<(), ClientError>) -> Result<bool, Error> {
    match result {
        Ok(()) => Ok(true),
        // A close can race with input. The output reader obtains the actual reason.
        Err(ClientError::Protocol(ref message)) if message == "stream channel is closed" => {
            Ok(false)
        }
        Err(error) => Err(error.into()),
    }
}

fn start_output(stream: Arc<Stream>) -> Result<Receiver<Result<End, Error>>, Error> {
    let (done, result) = mpsc::channel();
    let _output = thread::Builder::new()
        .name("krill-terminal-output".into())
        .spawn(move || {
            drop(done.send(read_output(&stream)));
        })?;
    Ok(result)
}

fn read_output(stream: &Stream) -> Result<End, Error> {
    let mut out = io::stdout().lock();
    loop {
        match stream.read()? {
            StreamEvent::Output(bytes) => {
                out.write_all(&bytes)?;
                out.flush()?;
            }
            StreamEvent::Closed { reason } => return Ok(End::Closed(reason)),
        }
    }
}

fn output_disconnected() -> Error {
    Error::failure("터미널 출력을 읽을 수 없습니다")
}
