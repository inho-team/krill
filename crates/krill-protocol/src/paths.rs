// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/paths.rs, Apache-2.0.
//! Shared filesystem layout for an isolated Krill session.

use std::env;
use std::fmt;
use std::path::PathBuf;

/// Filesystem locations shared by a core, its holders, and its clients.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SessionPaths {
    /// The session directory.
    pub root: PathBuf,
    /// The client-facing core socket.
    pub core_sock: PathBuf,
    /// The lock held by the active core.
    pub core_lock: PathBuf,
    /// The lock serializing client startup attempts.
    pub start_lock: PathBuf,
    /// The directory containing holder sockets.
    pub holders_dir: PathBuf,
    /// The persisted terminal registry and core generation.
    pub state_file: PathBuf,
}

impl SessionPaths {
    /// Resolves paths from `KRILL_HOME` and `KRILL_SESSION` without touching the filesystem.
    ///
    /// # Errors
    ///
    /// Returns an error when no data home can be resolved or the session name is invalid.
    pub fn resolve() -> Result<Self, PathsError> {
        let home = if let Some(home) = env::var_os("KRILL_HOME").filter(|path| !path.is_empty()) {
            PathBuf::from(home)
        } else {
            env::home_dir().ok_or(PathsError::NoHome)?.join(".krill")
        };
        let session = match env::var("KRILL_SESSION") {
            Ok(session) if valid_name(&session) => session,
            Err(env::VarError::NotPresent) => "default".into(),
            _ => return Err(PathsError::InvalidSession),
        };
        Ok(Self::at(home, &session))
    }

    /// Returns the database path for this session without touching the filesystem.
    #[must_use]
    pub fn db(&self) -> PathBuf {
        self.root.join("krill.db")
    }

    /// Returns the snapshot of the user's shell environment.
    pub fn shell_env(&self) -> PathBuf {
        self.root.join("shell-env.json")
    }

    /// Returns the configuration path shared across sessions.
    pub fn user_config(&self) -> Option<PathBuf> {
        Some(self.root.parent()?.parent()?.join("config.toml"))
    }

    /// Returns the directory for recovering unsaved editor buffers.
    pub fn editor_recovery(&self) -> PathBuf {
        self.root.join("editor-recovery")
    }

    /// Returns the remote transport's private configuration directory.
    pub fn remote_dir(&self) -> PathBuf {
        self.root.join("remote")
    }

    /// Returns the path to the daemon's persistent remote identity.
    pub fn remote_identity(&self) -> PathBuf {
        self.remote_dir().join("identity")
    }

    /// Returns the path to the daemon's push signing seed.
    pub fn remote_push_key(&self) -> PathBuf {
        self.remote_dir().join("push_key")
    }

    /// Returns the path to the remote listener configuration.
    pub fn remote_config(&self) -> PathBuf {
        self.remote_dir().join("config.toml")
    }

    /// Returns the path to the notification settings.
    pub fn push_settings(&self) -> PathBuf {
        self.remote_dir().join("push.toml")
    }

    /// Computes paths for an explicit data home and session.
    ///
    /// Use a session name already known to satisfy `[A-Za-z0-9_-]{1,64}`.
    /// Callers accepting untrusted names should use [`Self::resolve`] or validate first.
    pub fn at(home: PathBuf, session: &str) -> Self {
        let mut root = home;
        root.push("sessions");
        root.push(session);
        Self {
            core_sock: root.join("core.sock"),
            core_lock: root.join("core.lock"),
            start_lock: root.join("start.lock"),
            holders_dir: root.join("holders"),
            state_file: root.join("state.json"),
            root,
        }
    }
}

fn valid_name(name: &str) -> bool {
    (1..=64).contains(&name.len())
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

/// The session environment could not be resolved.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PathsError {
    /// Neither the configured data home nor the user's home is available.
    NoHome,
    /// The session name uses disallowed characters or has an invalid length.
    InvalidSession,
}

impl fmt::Display for PathsError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::NoHome => "cannot resolve Krill home",
            Self::InvalidSession => "KRILL_SESSION must match [A-Za-z0-9_-]{1,64}",
        })
    }
}

impl std::error::Error for PathsError {}
