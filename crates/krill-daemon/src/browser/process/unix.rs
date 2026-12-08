use std::io::{self, Read, Write};
use std::os::fd::AsFd;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use rustix::fs::{OFlags, fcntl_getfl, fcntl_setfl};

use super::Output;

const MAX_OUTPUT: usize = 8 << 20;
const MAX_STDERR: usize = 64 << 10;

pub(super) fn run(command: &mut Command, input: &[u8], timeout: Duration) -> io::Result<Output> {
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

fn collect(child: &mut Child, mut input: &[u8], deadline: Instant) -> io::Result<Output> {
    let mut stdin = Some(nonblocking(child.stdin.take())?);
    let mut stdout = Capture::new(nonblocking(child.stdout.take())?, MAX_OUTPUT);
    let mut stderr = Capture::new(nonblocking(child.stderr.take())?, MAX_STDERR);
    let mut status = None;
    loop {
        write_input(&mut stdin, &mut input)?;
        stdout.read()?;
        stderr.read()?;
        if status.is_none() {
            status = child.try_wait()?;
        }
        if let Some(status) = status
            && stdout.pipe.is_none()
            && stderr.pipe.is_none()
        {
            return Ok(Output {
                stdout: stdout.bytes,
                stderr: stderr.bytes,
                success: status.success(),
            });
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            // Dropping the nonblocking pipes releases this invocation even if a descendant
            // still has an open writer. The browser session owns its own lifecycle.
            return Err(io::ErrorKind::TimedOut.into());
        }
        thread::sleep(remaining.min(Duration::from_millis(5)));
    }
}

fn nonblocking<T: AsFd>(pipe: Option<T>) -> io::Result<T> {
    let pipe = pipe.ok_or_else(|| io::Error::other("missing process pipe"))?;
    fcntl_setfl(&pipe, fcntl_getfl(&pipe)? | OFlags::NONBLOCK)?;
    Ok(pipe)
}

fn write_input(pipe: &mut Option<ChildStdin>, remaining: &mut &[u8]) -> io::Result<()> {
    if remaining.is_empty() {
        *pipe = None;
    } else if let Some(writer) = pipe {
        match writer.write(remaining) {
            Ok(count) => *remaining = remaining.get(count..).ok_or(io::ErrorKind::InvalidData)?,
            Err(error) if error.kind() == io::ErrorKind::BrokenPipe => *pipe = None,
            Err(error) if transient(&error) => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

struct Capture<T> {
    pipe: Option<T>,
    bytes: Vec<u8>,
    limit: usize,
}

impl<T: Read> Capture<T> {
    fn new(pipe: T, limit: usize) -> Self {
        Self {
            pipe: Some(pipe),
            bytes: Vec::new(),
            limit,
        }
    }

    fn read(&mut self) -> io::Result<()> {
        let Some(pipe) = &mut self.pipe else {
            return Ok(());
        };
        let mut buffer = [0; 8192];
        match pipe.read(&mut buffer) {
            Ok(0) => self.pipe = None,
            Ok(count) if count <= self.limit - self.bytes.len() => {
                self.bytes
                    .extend_from_slice(buffer.get(..count).ok_or(io::ErrorKind::InvalidData)?);
            }
            Ok(_) => return Err(io::Error::other("agent-browser exceeded its output limit")),
            Err(error) if transient(&error) => {}
            Err(error) => return Err(error),
        }
        Ok(())
    }
}

fn transient(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
    )
}
