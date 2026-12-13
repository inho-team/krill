//! Owns the launch files and carries one request at a time over the helper socket.

use std::env;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::fd::OwnedFd;
use std::os::unix::net::{SocketAddr, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use krill_protocol::computer::{
    ComputerCall, ComputerResult, HelperError, HelperRequest, HelperResponse,
};
use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::io::Errno;

use crate::platform::{private_dir, private_file};

const START_TIMEOUT: Duration = Duration::from_secs(5);
const IO_TIMEOUT: Duration = Duration::from_secs(8);
const RESPONSE_LIMIT: u64 = 8 * 1024 * 1024;
const PERMISSION_TIMEOUT: Duration = Duration::from_secs(5);
const PERMISSION_OUTPUT_LIMIT: u64 = 4096;

pub(super) struct Link {
    io: BufReader<UnixStream>,
    files: LaunchFiles,
    next_id: u32,
}

impl Link {
    pub(super) fn start(
        directory: &Path,
        launch: &impl Fn(&Path, &Path) -> io::Result<()>,
    ) -> io::Result<Self> {
        let files = LaunchFiles::create(&std::path::absolute(directory)?)?;
        launch(&files.socket, &files.token_file)?;
        let stream = connect(&files.socket)?;
        stream.set_read_timeout(Some(IO_TIMEOUT))?;
        stream.set_write_timeout(Some(IO_TIMEOUT))?;
        let mut link = Self {
            io: BufReader::new(stream),
            files,
            next_id: 0,
        };
        let hello = link
            .exchange(&internal_call("handshake"))?
            .map_err(|error| io::Error::new(io::ErrorKind::PermissionDenied, error.message))?;
        if hello
            .get("protocolVersion")
            .and_then(ComputerResult::as_u64)
            != Some(1)
        {
            return Err(io::Error::other(
                "unsupported macOS helper protocol version",
            ));
        }
        // The helper has already read the token into memory.
        fs::remove_file(&link.files.token_file)?;
        Ok(link)
    }

    pub(super) fn exchange(
        &mut self,
        call: &ComputerCall,
    ) -> io::Result<Result<ComputerResult, HelperError>> {
        let request = HelperRequest {
            id: u64::from(self.next_id),
            call: ComputerCall {
                method: call.method.clone(),
                params: call.params.clone(),
            },
            token: self.files.token.clone(),
        };
        self.next_id = self.next_id.wrapping_add(1);
        let mut line = serde_json::to_vec(&request)?;
        line.push(b'\n');
        self.io.get_mut().write_all(&line)?;
        let reply = read_response(&mut self.io)?;
        if reply.id != request.id {
            return Err(io::Error::other(
                "macOS helper reply has a different request ID",
            ));
        }
        match (reply.outcome.ok, reply.outcome.result, reply.outcome.error) {
            (true, Some(result), None) => Ok(Ok(result)),
            (false, None, Some(error)) => Ok(Err(error)),
            _ => Err(io::Error::other("invalid macOS helper reply")),
        }
    }

    pub(super) fn terminate(&mut self) {
        let stream = self.io.get_ref();
        let timeout = Some(Duration::from_secs(1));
        if stream.set_read_timeout(timeout).is_ok() && stream.set_write_timeout(timeout).is_ok() {
            drop(self.exchange(&internal_call("terminate")));
        }
    }
}

fn internal_call(method: &str) -> ComputerCall {
    ComputerCall {
        method: method.into(),
        params: serde_json::Map::new(),
    }
}

fn read_response(io: &mut BufReader<UnixStream>) -> io::Result<HelperResponse> {
    let mut line = Vec::new();
    let _size = io.take(RESPONSE_LIMIT).read_until(b'\n', &mut line)?;
    if line.last() != Some(&b'\n') {
        return Err(if line.len() as u64 >= RESPONSE_LIMIT {
            io::Error::other("macOS helper response exceeds the size limit")
        } else {
            io::ErrorKind::UnexpectedEof.into()
        });
    }
    Ok(serde_json::from_slice(&line)?)
}

fn connect(path: &Path) -> io::Result<UnixStream> {
    let deadline = Instant::now() + START_TIMEOUT;
    loop {
        match UnixStream::connect(path) {
            Ok(stream) => return Ok(stream),
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
                ) && Instant::now() < deadline =>
            {
                thread::sleep(Duration::from_millis(20));
            }
            Err(error) => return Err(error),
        }
    }
}

struct LaunchFiles {
    socket: PathBuf,
    token_file: PathBuf,
    token: String,
}

impl LaunchFiles {
    fn create(directory: &Path) -> io::Result<Self> {
        private_dir(directory)?;
        let mut entropy = [0_u8; 32];
        File::open("/dev/urandom")?.read_exact(&mut entropy)?;
        let token = URL_SAFE_NO_PAD.encode(entropy);
        let suffix = token
            .get(..6)
            .ok_or_else(|| io::Error::other("missing socket suffix"))?;
        let socket = directory.join(format!("s{suffix}"));
        let _address = SocketAddr::from_pathname(&socket)?;
        let token_file = directory.join(format!("t{suffix}"));
        let mut file = private_file(&token_file)?;
        let paths = Self {
            socket,
            token_file,
            token,
        };
        file.write_all(paths.token.as_bytes())?;
        Ok(paths)
    }
}

impl Drop for LaunchFiles {
    fn drop(&mut self) {
        drop(fs::remove_file(&self.socket));
        drop(fs::remove_file(&self.token_file));
    }
}

pub(super) fn launch(socket: &Path, token_file: &Path) -> io::Result<()> {
    let status = Command::new("/usr/bin/open")
        .args(["-g", "-n", "-a"])
        .arg(app_path()?)
        .args(["--args", "--agent", "--socket"])
        .arg(socket)
        .arg("--token-file")
        .arg(token_file)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::null())
        .status()?;
    status
        .success()
        .then_some(())
        .ok_or_else(|| io::Error::other("LaunchServices could not start Krill Computer Use"))
}

pub(super) fn permission_status() -> io::Result<ComputerResult> {
    probe_permissions(
        &app_path()?.join("Contents/MacOS/krill-computer-use-macos"),
        PERMISSION_TIMEOUT,
    )
}

pub(super) fn probe_permissions(path: &Path, timeout: Duration) -> io::Result<ComputerResult> {
    // A socket gives stdout a read deadline without an extra thread or an unbounded pipe drain.
    let (reader, writer) = UnixStream::pair()?;
    let deadline = Instant::now() + timeout;
    let mut child = Command::new(path)
        .arg("--permission-status")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(OwnedFd::from(writer))
        .spawn()?;
    let (stdout, status) = read_permission_output(reader, deadline)
        .and_then(|stdout| {
            wait_for_permission_exit(&mut child, deadline).map(|status| (stdout, status))
        })
        .map_err(|error| stop_permission_helper(&mut child, error))?;
    if !status.success() {
        return Err(io::Error::other(format!(
            "macOS helper permission-status failed ({status})"
        )));
    }
    Ok(serde_json::from_slice(&stdout)?)
}

fn read_permission_output(reader: UnixStream, deadline: Instant) -> io::Result<Vec<u8>> {
    reader.set_nonblocking(true)?;
    let mut reader = reader.take(PERMISSION_OUTPUT_LIMIT + 1);
    let mut output = Vec::new();
    loop {
        // Darwin can reject socket timeout changes after the writer closes, even with data pending.
        let wait = Timespec::try_from(time_left(deadline)?).map_err(io::Error::other)?;
        let mut fds = [PollFd::new(reader.get_ref(), PollFlags::IN)];
        match poll(&mut fds, Some(&wait)) {
            Ok(0) => return Err(permission_timeout()),
            Ok(_) => {}
            Err(Errno::INTR) => continue,
            Err(error) => return Err(error.into()),
        }
        match reader.read_to_end(&mut output) {
            Ok(_) => break,
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {}
            Err(error) => return Err(error),
        }
    }
    if reader.limit() == 0 {
        return Err(io::Error::other(
            "macOS helper permission-status output exceeds the size limit",
        ));
    }
    Ok(output)
}

fn wait_for_permission_exit(child: &mut Child, deadline: Instant) -> io::Result<ExitStatus> {
    loop {
        let remaining = time_left(deadline)?;
        if let Some(status) = child.try_wait()? {
            return Ok(status);
        }
        thread::sleep(remaining.min(Duration::from_millis(10)));
    }
}

fn time_left(deadline: Instant) -> io::Result<Duration> {
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        return Err(permission_timeout());
    }
    Ok(remaining)
}

fn permission_timeout() -> io::Error {
    io::Error::new(
        io::ErrorKind::TimedOut,
        "macOS helper permission-status timed out",
    )
}

fn stop_permission_helper(child: &mut Child, error: io::Error) -> io::Error {
    match child.kill().and_then(|()| child.wait()) {
        Ok(_) => error,
        Err(cleanup) => io::Error::new(
            error.kind(),
            format!("{error}; could not stop macOS permission helper: {cleanup}"),
        ),
    }
}

fn app_path() -> io::Result<PathBuf> {
    let app = env::var_os("KRILL_COMPUTER_APP").map_or_else(
        || env::home_dir().map(|home| home.join(".krill/apps/Krill Computer Use.app")),
        |app| Some(PathBuf::from(app)),
    );
    app.filter(|path| path.is_dir())
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Krill Computer Use.app is missing"))
}
