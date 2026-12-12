//! Captures both streams without allowing unbounded Git output or wait times.

use std::io::{self, Read, Write};
use std::process::{Child, Command, Output, Stdio};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use krill_core::platform::git;

pub(super) const STDOUT_LIMIT: usize = 1024 * 1024;
const STDERR_LIMIT: usize = 64 * 1024;
const POLL: Duration = Duration::from_millis(10);

pub(super) fn run(command: Command, timeout: Duration) -> io::Result<Output> {
    let (output, limited) = run_bounded(command, timeout)?;
    if output.status.success() && limited {
        return Err(io::Error::other("git standard output exceeded 1 MiB"));
    }
    Ok(output)
}

pub(super) fn run_bounded(command: Command, timeout: Duration) -> io::Result<(Output, bool)> {
    run_limited(command, timeout, STDOUT_LIMIT, None)
}

pub(super) fn run_limited(
    mut command: Command,
    timeout: Duration,
    limit: usize,
    input: Option<&[u8]>,
) -> io::Result<(Output, bool)> {
    git::isolate(&mut command);
    if input.is_some() {
        let _command = command.stdin(Stdio::piped());
    }
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let (status, stdout, stderr) = match collect(&mut child, timeout, limit, input) {
        Ok(collected) => collected,
        Err(error) => {
            git::terminate(&mut child);
            return Err(error);
        }
    };
    let stdout = join(stdout)?;
    let stderr = join(stderr)?;
    Ok((
        Output {
            status,
            stdout: stdout.bytes,
            stderr: stderr.bytes,
        },
        stdout.overflow,
    ))
}

struct Captured {
    bytes: Vec<u8>,
    overflow: bool,
}

type Reader = JoinHandle<io::Result<Captured>>;

fn collect(
    child: &mut Child,
    timeout: Duration,
    limit: usize,
    input: Option<&[u8]>,
) -> io::Result<(std::process::ExitStatus, Reader, Reader)> {
    let deadline = Instant::now() + timeout;
    let stdout = reader(child.stdout.take(), limit)?;
    let stderr = reader(child.stderr.take(), STDERR_LIMIT)?;
    let stdin = input.map(|input| writer(child, input)).transpose()?;
    let status = loop {
        // Do not reap the process before the pipes close. Its PID remains
        // reserved if a descendant inherits a pipe and the group must be killed.
        if stdout.is_finished()
            && stderr.is_finished()
            && stdin.as_ref().is_none_or(JoinHandle::is_finished)
            && let Some(status) = child.try_wait()?
        {
            break status;
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "git command timed out",
            ));
        }
        thread::sleep(remaining.min(POLL));
    };
    if let Some(stdin) = stdin
        && status.success()
    {
        stdin
            .join()
            .map_err(|_| io::Error::other("git input writer failed"))??;
    }
    Ok((status, stdout, stderr))
}

fn writer(child: &mut Child, input: &[u8]) -> io::Result<JoinHandle<io::Result<()>>> {
    let mut pipe = child
        .stdin
        .take()
        .ok_or_else(|| io::Error::other("git input pipe is unavailable"))?;
    let input = input.to_vec();
    thread::Builder::new()
        .name("git-input".into())
        .spawn(move || pipe.write_all(&input))
}

fn reader(stream: Option<impl Read + Send + 'static>, limit: usize) -> io::Result<Reader> {
    let stream = stream.ok_or_else(|| io::Error::other("git output pipe is unavailable"))?;
    thread::Builder::new()
        .name("git-output".into())
        .spawn(move || capture(stream, limit))
}

fn join(reader: JoinHandle<io::Result<Captured>>) -> io::Result<Captured> {
    reader
        .join()
        .map_err(|_| io::Error::other("git output reader failed"))?
}

fn capture(mut stream: impl Read, limit: usize) -> io::Result<Captured> {
    let mut result = Captured {
        bytes: Vec::new(),
        overflow: false,
    };
    let mut buffer = [0; 4096];
    loop {
        let available = stream.read(&mut buffer)?;
        if available == 0 {
            return Ok(result);
        }
        let take = available.min(limit - result.bytes.len());
        result
            .bytes
            .extend_from_slice(buffer.get(..take).ok_or(io::ErrorKind::InvalidData)?);
        result.overflow |= take < available;
    }
}

#[cfg(test)]
mod tests {
    use std::io;

    use super::capture;

    #[test]
    fn git_output_capture_is_bounded() {
        let result = capture(io::Cursor::new(b"abcdef"), 4).expect("bounded capture");
        assert_eq!(result.bytes, b"abcd");
        assert!(result.overflow);
    }

    #[cfg(unix)]
    #[test]
    fn git_capture_times_out_when_a_descendant_keeps_pipes_open() {
        use std::process::Command;
        use std::time::{Duration, Instant};
        use std::{env, fs};

        let home = env::temp_dir().join(format!("krill-git-timeout-{}", std::process::id()));
        fs::create_dir(&home).expect("test home");
        let mut command = Command::new("/bin/sh");
        let _command = command.args(["-c", "sleep 30 &"]).env("HOME", &home);
        let start = Instant::now();
        let result = super::run(command, Duration::from_millis(50));
        fs::remove_dir(home).expect("remove test home");
        assert_eq!(
            result.expect_err("inherited output pipe").kind(),
            io::ErrorKind::TimedOut
        );
        assert!(start.elapsed() < Duration::from_secs(2));
    }
}
