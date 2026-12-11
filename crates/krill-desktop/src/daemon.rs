//! Daemon connection and the terminal calls the desktop makes.

use std::ffi::OsString;
use std::fmt;
use std::path::{Path, PathBuf};

use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{
    self, Empty, LsResult, RunParams, RunResult, TermId, TermInfo, TermState,
};
use krill_protocol::paths::SessionPaths;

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
            Self::Paths(cause) => write!(f, "krill 세션 경로를 찾지 못했습니다: {cause}"),
            Self::Connect(cause) => write!(f, "krill 데몬에 연결하지 못했습니다: {cause}"),
            Self::Rpc(cause) => write!(f, "krill 데몬 요청이 실패했습니다: {cause}"),
            Self::Attach(cause) => write!(f, "터미널에 연결하지 못했습니다: {cause}"),
        }
    }
}

impl std::error::Error for DesktopError {}

/// A terminal as listed in the sidebar.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TermEntry {
    /// Daemon terminal identifier.
    pub id: TermId,
    /// Label, else the agent name, else a numbered default title.
    pub title: String,
    /// Whether the program is starting or running.
    pub running: bool,
}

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

/// Connects to the session named by `KRILL_HOME` and `KRILL_SESSION`, starting the daemon if needed.
///
/// # Errors
/// Returns [`DesktopError::Paths`] when the session cannot be resolved and
/// [`DesktopError::Connect`] when the daemon cannot be reached.
pub fn connect() -> Result<Client, DesktopError> {
    let paths = SessionPaths::resolve().map_err(|error| DesktopError::Paths(error.to_string()))?;
    let home = paths
        .root
        .ancestors()
        .nth(2)
        .ok_or_else(|| DesktopError::Paths(paths.root.display().to_string()))?
        .to_path_buf();
    let exe = daemon_exe(std::env::var_os("KRILL_DAEMON_EXE"), &home);
    connect_at(paths, exe)
}

/// Connects to the session at `paths`, starting `daemon_exe` if needed.
///
/// # Errors
/// Returns [`DesktopError::Connect`] when the daemon cannot be reached.
pub fn connect_at(paths: SessionPaths, daemon_exe: PathBuf) -> Result<Client, DesktopError> {
    Client::connect(&ConnectOptions::new(paths, daemon_exe))
        .map_err(|error| DesktopError::Connect(error.to_string()))
}

/// Lists the daemon's terminals in identifier order.
///
/// # Errors
/// Returns [`DesktopError::Rpc`] when the request fails.
pub fn terminals(client: &Client) -> Result<Vec<TermEntry>, DesktopError> {
    let listed: LsResult = client.call(api::LS, &Empty {}).map_err(rpc)?;
    Ok(listed.terms.iter().map(entry).collect())
}

/// Starts the user's login shell in the home directory.
///
/// # Errors
/// Returns [`DesktopError::Rpc`] when the daemon cannot start it.
pub fn spawn_shell(client: &Client, cols: u16, rows: u16) -> Result<TermId, DesktopError> {
    spawn(client, shell_argv(), cols, rows)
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

fn shell_argv() -> Vec<String> {
    if cfg!(windows) {
        vec![std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into())]
    } else {
        let shell = std::env::var("SHELL")
            .ok()
            .filter(|shell| !shell.is_empty());
        vec![shell.unwrap_or_else(|| "/bin/sh".into()), "-l".into()]
    }
}

fn entry(info: &TermInfo) -> TermEntry {
    let title = info
        .label
        .clone()
        .filter(|label| !label.is_empty())
        .or_else(|| info.agent.map(|agent| format!("{agent:?}")))
        .unwrap_or_else(|| format!("터미널 {}", info.id));
    TermEntry {
        id: info.id,
        title,
        running: matches!(info.state, TermState::Starting | TermState::Running),
    }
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
