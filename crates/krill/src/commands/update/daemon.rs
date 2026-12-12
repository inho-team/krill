//! Readiness and shutdown checks for an update's daemon cutover.

use std::env;
use std::fs::{self, File, OpenOptions};
use std::io;
#[cfg(unix)]
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};

use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::{api::DaemonInfoResult, paths::SessionPaths};
use serde::{Deserialize, Serialize};

use crate::{commands::Error, platform};

const TIMEOUT: Duration = Duration::from_secs(10);
const RPC: Duration = Duration::from_secs(1);
const POLL: Duration = Duration::from_millis(25);

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Session {
    pub(super) home: PathBuf,
    name: String,
}

impl Session {
    pub(super) fn from_paths(paths: &SessionPaths) -> Result<Self, Error> {
        let (home, name) = paths
            .root
            .parent()
            .and_then(Path::parent)
            .zip(paths.root.file_name().and_then(|name| name.to_str()))
            .ok_or_else(|| Error::failure("업데이트할 세션 경로가 잘못되었습니다"))?;
        Ok(Self {
            home: std::path::absolute(home)?,
            name: name.to_owned(),
        })
    }

    pub(super) fn isolated() -> Self {
        let parent = if cfg!(unix) {
            PathBuf::from("/tmp")
        } else {
            env::temp_dir()
        };
        let (_, id) = uuid::Uuid::new_v4().as_u64_pair();
        Self {
            home: parent.join(format!("ku-{id:016x}")),
            name: "probe".to_owned(),
        }
    }

    pub(super) fn paths(&self) -> SessionPaths {
        SessionPaths::at(self.home.clone(), &self.name)
    }

    pub(super) fn lock(&self) -> Result<File, Error> {
        let paths = self.paths();
        create_private(&paths.root)?;
        lock(&paths.start_lock)
    }

    pub(super) fn running(&self) -> Result<Option<(Client, DaemonInfoResult)>, Error> {
        let options = ConnectOptions::new(self.paths(), PathBuf::new());
        match Client::connect_unversioned(&options) {
            Ok(client) => {
                let info = client.daemon_info_unversioned(RPC)?.daemon;
                Ok(Some((client, info)))
            }
            Err(ClientError::Io(error))
                if matches!(
                    error.kind(),
                    io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
                ) =>
            {
                Ok(None)
            }
            Err(error) => Err(error.into()),
        }
    }

    /// A closed socket can precede the final state flush and lock release.
    pub(super) fn stop(&self, pending: Option<u32>) -> Result<(), Error> {
        let deadline = Instant::now() + TIMEOUT;
        let lock = self.paths().core_lock;
        let mut stopped = None;
        loop {
            if stopped.is_none() {
                stopped = self.request_stop()?;
            }
            if !running_pid(stopped)? && !running_pid(pending)? && !platform::core_locked(&lock)? {
                return Ok(());
            }
            pause(
                deadline,
                "이전 데몬이 종료될 때까지 기다렸지만 종료를 확인하지 못했습니다",
            )?;
        }
    }

    fn request_stop(&self) -> Result<Option<u32>, Error> {
        let Some((client, info)) = self.running()? else {
            return Ok(None);
        };
        client.daemon_stop_unversioned(RPC)?;
        Ok(Some(info.pid))
    }

    pub(super) fn wait_for_launch(
        &self,
        pending: Option<u32>,
    ) -> Result<Option<(Client, DaemonInfoResult)>, Error> {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let running = self.running()?;
            if running.is_some() || !running_pid(pending)? {
                return Ok(running);
            }
            pause(deadline, "기록된 데몬이 아직 시작 중입니다")?;
        }
    }

    pub(super) fn start(
        &self,
        binary: &Path,
        expected: &str,
        isolated: bool,
        record: impl FnOnce(u32) -> Result<(), Error>,
    ) -> Result<Child, Error> {
        if isolated {
            create_private(&self.home)?;
        }
        let mut command = start_command(binary);
        let _command = command
            .arg("serve")
            .env("KRILL_HOME", &self.home)
            .env("KRILL_SESSION", &self.name)
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if isolated {
            let _command = command
                .env("KRILL_WIKI_DIR", self.home.join("wiki"))
                .env("KRILL_BOTS_DIR", self.home.join("bots"));
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            let _command = command.process_group(0);
        }
        let mut child = command.spawn()?;
        let recorded = record(child.id());
        #[cfg(unix)]
        let recorded = recorded.and_then(|()| allow_launch(&mut child));
        let ready = recorded.and_then(|()| self.wait_ready(&mut child, expected));
        if let Err(error) = ready {
            return match stop_child(&mut child) {
                Ok(()) => Err(error),
                Err(stop) => Err(Error::failure(format!(
                    "{} ({})",
                    error.message, stop.message
                ))),
            };
        }
        Ok(child)
    }

    fn wait_ready(&self, child: &mut Child, expected: &str) -> Result<(), Error> {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            if let Some(status) = child.try_wait()? {
                return Err(Error::failure(format!(
                    "후보 데몬이 준비되기 전에 종료됐습니다 ({status})"
                )));
            }
            let Ok(Some((_, info))) = self.running() else {
                pause(deadline, "후보 데몬의 응답을 확인하지 못했습니다")?;
                continue;
            };
            if info.pid != child.id() || info.build_id != expected {
                return Err(Error::failure(format!(
                    "후보 데몬의 빌드가 일치하지 않습니다(기대 {expected}, 응답 {})",
                    info.build_id
                )));
            }
            return Ok(());
        }
    }
}

fn running_pid(pid: Option<u32>) -> io::Result<bool> {
    pid.map_or(Ok(false), platform::process_exists)
}

#[cfg(unix)]
fn start_command(binary: &Path) -> Command {
    // EOF aborts a launcher if its parent exits before recording the PID.
    let mut command = Command::new("/bin/sh");
    let _command = command
        .args([
            "-c",
            r#"IFS= read -r gate && [ "$gate" = start ] && exec "$@" </dev/null"#,
        ])
        .arg("krill-update")
        .arg(binary)
        .stdin(Stdio::piped());
    command
}

#[cfg(not(unix))]
fn start_command(binary: &Path) -> Command {
    let mut command = Command::new(binary);
    let _command = command.stdin(Stdio::null());
    command
}

#[cfg(unix)]
fn allow_launch(child: &mut Child) -> Result<(), Error> {
    child
        .stdin
        .take()
        .ok_or_else(|| Error::failure("데몬 시작 승인을 전달할 수 없습니다"))?
        .write_all(b"start\n")?;
    Ok(())
}

pub(super) fn stop_child(child: &mut Child) -> Result<(), Error> {
    if child.try_wait()?.is_some() {
        return Ok(());
    }
    #[cfg(unix)]
    {
        use rustix::process::{Pid, Signal, kill_process};
        let pid = i32::try_from(child.id())
            .ok()
            .and_then(Pid::from_raw)
            .ok_or_else(|| Error::failure("후보 데몬의 PID를 확인할 수 없습니다"))?;
        match kill_process(pid, Signal::TERM) {
            Ok(()) | Err(rustix::io::Errno::SRCH) => {}
            Err(error) => return Err(io::Error::from(error).into()),
        }
    }
    #[cfg(not(unix))]
    child.kill()?;
    let deadline = Instant::now() + TIMEOUT;
    while child.try_wait()?.is_none() {
        pause(deadline, "후보 데몬이 종료되지 않았습니다")?;
    }
    Ok(())
}

pub(super) fn build_id(binary: &Path, version: impl std::fmt::Display) -> io::Result<String> {
    // This is the daemon's executable_build_id format, including the exact archive executable.
    let metadata = binary.metadata()?;
    let stamp = match metadata.modified()?.duration_since(UNIX_EPOCH) {
        Ok(offset) => offset.as_nanos().to_string(),
        Err(offset) => format!("-{}", offset.duration().as_nanos()),
    };
    Ok(format!("{version}-{}-{stamp}", metadata.len()))
}

pub(super) fn lock(path: &Path) -> Result<File, Error> {
    let mut options = OpenOptions::new();
    let _options = options.create(true).truncate(false).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let _options = options.mode(0o600);
    }
    let file = options.open(path)?;
    let deadline = Instant::now() + TIMEOUT;
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(fs::TryLockError::WouldBlock) => {
                pause(deadline, "다른 프로세스가 업데이트 잠금을 사용 중입니다")?;
            }
            Err(fs::TryLockError::Error(error)) => return Err(error.into()),
        }
    }
}

pub(super) fn create_private(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    let _builder = builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        let _builder = builder.mode(0o700);
    }
    builder.create(path)
}

fn pause(deadline: Instant, message: &str) -> Result<(), Error> {
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        return Err(Error::failure(message));
    }
    thread::sleep(remaining.min(POLL));
    Ok(())
}
