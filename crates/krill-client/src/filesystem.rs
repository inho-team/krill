//! Directory pages and connection-scoped filesystem observations.

use krill_protocol::fs::{
    FS_LIST, FS_WATCH, FsListParams, FsListResult, FsWatchParams, FsWatchResult,
};
use krill_protocol::git::{GIT_WATCH_STATUS, GitWatchParams, GitWatchResult};

use crate::{Client, ClientError};

impl Client {
    /// Reads one sorted page of immediate children.
    ///
    /// # Errors
    ///
    /// Returns an error if the RPC fails or the directory cannot be read.
    pub fn list_directory(&self, params: &FsListParams) -> Result<FsListResult, ClientError> {
        self.call(FS_LIST, params)
    }

    /// Replaces Files coverage for this connection.
    ///
    /// Subscribe to events first and read the requested directories after this call.
    /// Re-read all observed paths after a missed event or an overflow.
    ///
    /// # Errors
    ///
    /// Returns an error for invalid requests or a failed RPC.
    pub fn watch_files(&self, params: &FsWatchParams) -> Result<FsWatchResult, ClientError> {
        self.call(FS_WATCH, params)
    }

    /// Replaces Changes coverage for this connection.
    ///
    /// Subscribe to events first and refresh status after this call and on Git changes
    /// or missed events. An incomplete result indicates limited automatic coverage.
    ///
    /// # Errors
    ///
    /// Returns an error if Git cannot resolve the worktree or the RPC fails.
    pub fn watch_git_status(&self, params: &GitWatchParams) -> Result<GitWatchResult, ClientError> {
        self.call(GIT_WATCH_STATUS, params)
    }
}
