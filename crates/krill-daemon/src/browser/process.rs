use std::io::{self, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

const MAX_OUTPUT: u64 = 8 << 20;
const MAX_STDERR: u64 = 64 << 10;

pub(super) struct Output {
    pub(super) stdout: Vec<u8>,
    pub(super) stderr: Vec<u8>,
    pub(super) success: bool,
}

pub(super) fn run(command: &mut Command, input: Vec<u8>, timeout: Duration) -> io::Result<Output> {
    let deadline = Instant::now() + timeout;
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let result = collect(&mut child, input, deadline);
    if result.is_err() {
        drop(child.kill());
        drop(child.wait());
    }
    result
}

fn collect(child: &mut Child, input: Vec<u8>, deadline: Instant) -> io::Result<Output> {
    if let Some(mut stdin) = child.stdin.take()
        && !input.is_empty()
    {
        let _writer = thread::Builder::new().spawn(move || drop(stdin.write_all(&input)))?;
    }
    let stdout = drain(child.stdout.take(), MAX_OUTPUT)?;
    let stderr = drain(child.stderr.take(), MAX_STDERR)?;
    let success = loop {
        if let Some(status) = child.try_wait()? {
            break status.success();
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        thread::sleep(remaining.min(Duration::from_millis(5)));
    };
    Ok(Output {
        stdout: receive(&stdout, deadline)?,
        stderr: receive(&stderr, deadline)?,
        success,
    })
}

fn drain(
    pipe: Option<impl Read + Send + 'static>,
    limit: u64,
) -> io::Result<Receiver<io::Result<Vec<u8>>>> {
    let pipe = pipe.ok_or_else(|| io::Error::other("missing process output pipe"))?;
    let (send, receive) = mpsc::sync_channel(1);
    let _reader = thread::Builder::new().spawn(move || {
        let mut bytes = Vec::new();
        let result = pipe
            .take(limit + 1)
            .read_to_end(&mut bytes)
            .and_then(|length| {
                if u64::try_from(length).unwrap_or(u64::MAX) > limit {
                    Err(io::Error::other("agent-browser exceeded its output limit"))
                } else {
                    Ok(bytes)
                }
            });
        drop(send.send(result));
    })?;
    Ok(receive)
}

fn receive(receiver: &Receiver<io::Result<Vec<u8>>>, deadline: Instant) -> io::Result<Vec<u8>> {
    receiver
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|error| match error {
            mpsc::RecvTimeoutError::Timeout => io::ErrorKind::TimedOut.into(),
            mpsc::RecvTimeoutError::Disconnected => io::Error::other("lost agent-browser output"),
        })?
}
