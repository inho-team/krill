//! Daemon connection and the terminal calls the desktop makes.

use std::ffi::OsString;
use std::fmt;
use std::path::{Path, PathBuf};

use krill_client::watch::Connector;
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{self, RunParams, RunResult, TermId};
use krill_protocol::paths::SessionPaths;

use crate::text;

/// A failure the desktop shows to the user.
#[derive(Debug)]
pub enum DesktopError {
    /// The session directory could not be resolved.
    Paths(String),
    /// The daemon could not be reached or started.
    Connect(String),
    /// The daemon rejected or failed a request.
    Rpc(String),
    /// A terminal could not be attached.
    Attach(String),
}

impl fmt::Display for DesktopError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Paths(cause) => write!(
                f,
                "{}: {cause}",
                text::workspace::SESSION_PATHS_FAILED.get()
            ),
            Self::Connect(cause) => write!(
                f,
                "{}: {cause}",
                text::workspace::DAEMON_CONNECT_FAILED.get()
            ),
            Self::Rpc(cause) => write!(
                f,
                "{}: {cause}",
                text::workspace::DAEMON_REQUEST_FAILED.get()
            ),
            Self::Attach(cause) => write!(f, "{}: {cause}", text::workspace::ATTACH_FAILED.get()),
        }
    }
}

impl std::error::Error for DesktopError {}

/// Returns the daemon executable: `env` when set, else `<home>/bin/krill-daemon`.
#[must_use]
pub fn daemon_exe(env: Option<OsString>, home: &Path) -> PathBuf {
    match env.filter(|value| !value.is_empty()) {
        Some(path) => PathBuf::from(path),
        None => home
            .join("bin")
            .join(format!("krill-daemon{}", std::env::consts::EXE_SUFFIX)),
    }
}

/// The kind this app names in its hello on local connections.
///
/// The daemon lets only a local connection that names the desktop app (or a paired device)
/// approve wiki batches, curator changes and bot memory proposals.
const CLIENT_KIND: Option<&str> = Some("desktop");

/// Returns a connector for the session named by `KRILL_HOME` and `KRILL_SESSION`.
///
/// Each call of the connector starts the daemon if it is not running.
///
/// # Errors
/// Returns [`DesktopError::Paths`] when the session cannot be resolved.
pub fn connector() -> Result<Connector, DesktopError> {
    let paths = SessionPaths::resolve().map_err(|error| DesktopError::Paths(error.to_string()))?;
    let home = paths
        .root
        .ancestors()
        .nth(2)
        .ok_or_else(|| DesktopError::Paths(paths.root.display().to_string()))?
        .to_path_buf();
    let options = ConnectOptions::new(
        paths,
        daemon_exe(std::env::var_os("KRILL_DAEMON_EXE"), &home),
    );
    Ok(Box::new(move || Client::connect_as(&options, CLIENT_KIND)))
}

/// Connects to the session at `paths`, starting `daemon_exe` if needed.
///
/// # Errors
/// Returns [`DesktopError::Connect`] when the daemon cannot be reached.
pub fn connect_at(paths: SessionPaths, daemon_exe: PathBuf) -> Result<Client, DesktopError> {
    Client::connect_as(&ConnectOptions::new(paths, daemon_exe), CLIENT_KIND)
        .map_err(|error| DesktopError::Connect(error.to_string()))
}

/// Starts `argv` in the home directory with `TERM=xterm-256color`.
///
/// # Errors
/// Returns [`DesktopError::Rpc`] when the daemon cannot start it.
pub fn spawn(
    client: &Client,
    argv: Vec<String>,
    cols: u16,
    rows: u16,
) -> Result<TermId, DesktopError> {
    let params = RunParams {
        request_id: None,
        argv,
        cwd: std::env::home_dir().unwrap_or_default(),
        env: vec![("TERM".into(), "xterm-256color".into())],
        label: None,
        agent: None,
        cols,
        rows,
    };
    let run: RunResult = client.call(api::RUN, &params).map_err(rpc)?;
    Ok(run.id)
}

#[expect(
    clippy::needless_pass_by_value,
    reason = "used directly as a map_err adapter"
)]
fn rpc(error: ClientError) -> DesktopError {
    DesktopError::Rpc(error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn daemon_exe_prefers_env() {
        assert_eq!(
            daemon_exe(Some("/x/d".into()), Path::new("/h")),
            PathBuf::from("/x/d")
        );
    }

    #[test]
    fn daemon_exe_defaults_to_home_bin() {
        let expected = PathBuf::from(format!(
            "/h/bin/krill-daemon{}",
            std::env::consts::EXE_SUFFIX
        ));
        assert_eq!(daemon_exe(None, Path::new("/h")), expected);
        assert_eq!(daemon_exe(Some(OsString::new()), Path::new("/h")), expected);
    }
}
