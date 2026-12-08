// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/client.rs, Apache-2.0.

use std::ffi::OsStr;
use std::fs::{self, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::{Arc, mpsc};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::platform::{Stream, holder_command};

use super::connection::{self, WAIT, Worker};
use super::{RuntimeError, Shared};

pub(super) fn launch(shared: &Arc<Shared>, executable: &Path) -> Result<Worker, RuntimeError> {
    let path = holder_path(shared);
    let (reap, child) = mpsc::channel::<Child>();
    let _reaper = thread::Builder::new()
        .name("core-reap-holder".into())
        .spawn(move || {
            if let Ok(mut child) = child.recv() {
                drop(child.wait());
            }
        })?;
    let mut child = spawn_child(shared, executable, &path)?;
    let deadline = Instant::now() + WAIT;
    let next_id_before_adoption = shared.lock().saved.next_id;
    let ready = wait_for_socket(&path, &mut child, deadline)
        .and_then(|stream| {
            connection::adopt(
                path.clone(),
                stream,
                shared,
                deadline,
                next_id_before_adoption,
            )
        })
        .and_then(|worker| worker.ok_or(RuntimeError::Disconnected));
    match ready {
        Ok(worker) => {
            if let Err(mpsc::SendError(mut child)) = reap.send(child) {
                drop(child.kill());
                drop(child.wait());
                worker.stop(false);
                return Err(io::Error::other("holder reaper stopped").into());
            }
            Ok(worker)
        }
        Err(error) => {
            drop(child.kill());
            drop(child.wait());
            drop(fs::remove_file(path));
            Err(error)
        }
    }
}

fn spawn_child(shared: &Shared, executable: &Path, socket: &Path) -> io::Result<Child> {
    let root = &shared.paths.root;
    let home = root
        .parent()
        .and_then(Path::parent)
        .unwrap_or_else(|| Path::new("."));
    let session = root.file_name().unwrap_or_else(|| OsStr::new("default"));
    let log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(root.join("holder.log"))?;
    holder_command(executable)
        .args([
            OsStr::new("hold"),
            OsStr::new("--socket"),
            socket.as_os_str(),
        ])
        .env("KRILL_HOME", home)
        .env("KRILL_SESSION", session)
        .env("KRILL_HOLDER_BUILD_ID", &shared.build)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(log))
        .spawn()
}

fn holder_path(shared: &Shared) -> PathBuf {
    // Full build identity travels in Welcome. Keep the endpoint short for Unix socket limits.
    let build: String = shared
        .build
        .chars()
        .take(16)
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    shared
        .paths
        .holders_dir
        .join(format!("{build}-{stamp:x}.sock"))
}

fn wait_for_socket(
    path: &Path,
    child: &mut Child,
    deadline: Instant,
) -> Result<Stream, RuntimeError> {
    loop {
        match Stream::connect(path) {
            Ok(stream) => return Ok(stream),
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
                ) => {}
            Err(error) => return Err(error.into()),
        }
        if let Some(exit) = child.try_wait()? {
            return Err(RuntimeError::Spawn(format!(
                "holder process stopped during startup: {exit}"
            )));
        }
        if Instant::now() >= deadline {
            return Err(RuntimeError::Spawn(
                "holder socket did not become ready".into(),
            ));
        }
        thread::sleep(Duration::from_millis(10));
    }
}
