//! Stable string error codes for command output and RPC messages.

/// The requested resource does not exist.
pub const NOT_FOUND: &str = "not_found";

/// The operation exceeded its time limit.
pub const TIMEOUT: &str = "timeout";

/// A local Unix socket path exceeds the platform limit.
pub const SOCKET_PATH_TOO_LONG: &str = "socket_path_too_long";

/// The response exceeded the daemon's per-connection reply budget.
pub const RESPONSE_TOO_LARGE: &str = "response_too_large";

/// A terminal identifier is required.
pub const TERMINAL_REQUIRED: &str = "terminal_required";

/// The selector matches multiple resources.
pub const SELECTOR_AMBIGUOUS: &str = "selector_ambiguous";

/// The request identifier was reused with different input.
pub const REQUEST_CONFLICT: &str = "request_conflict";

/// The request may have taken effect before its outcome could be stored.
pub const REQUEST_UNCONFIRMED: &str = "request_unconfirmed";

/// The worker no longer matches the recorded identity.
pub const WORKER_IDENTITY_CHANGED: &str = "worker_identity_changed";

/// The browser tool is unavailable.
pub const BROWSER_UNAVAILABLE: &str = "browser_unavailable";

/// The browser operation failed.
pub const BROWSER_ERROR: &str = "browser_error";

/// The browser element reference is stale.
pub const BROWSER_STALE_REF: &str = "browser_stale_ref";

/// A browser dialog is blocking the operation.
pub const BROWSER_DIALOG_OPEN: &str = "browser_dialog_open";

/// Computer control is unsupported on this platform.
pub const COMPUTER_UNSUPPORTED: &str = "computer_unsupported";

/// The computer operation failed.
pub const COMPUTER_ERROR: &str = "computer_error";

/// The Git command failed.
pub const GIT_FAILED: &str = "git_failed";

/// The directory is outside a Git working tree.
pub const NOT_A_REPOSITORY: &str = "not_a_repository";

/// The request arguments are invalid.
pub const INVALID_PARAMS: &str = "invalid_params";

/// The command failed without a more specific error code.
pub const COMMAND_FAILED: &str = "command_failed";

/// The terminal is still running.
pub const TERMINAL_ACTIVE: &str = "terminal_active";

/// The terminal is temporarily unavailable.
pub const TERMINAL_UNAVAILABLE: &str = "terminal_unavailable";

/// The client and daemon use different protocol versions.
pub const PROTOCOL_MISMATCH: &str = "protocol_mismatch";

/// The file on disk differs from the expected hash.
pub const FS_CONFLICT: &str = "fs_conflict";

/// The file is outside the allowed project or worktree.
pub const FS_FORBIDDEN: &str = "fs_forbidden";

/// The file exceeds the read size limit.
pub const FS_TOO_LARGE: &str = "fs_too_large";

/// The file is binary and cannot be edited as text.
pub const FS_BINARY: &str = "fs_binary";

/// The document is not open for this connection.
pub const DOC_NOT_OPEN: &str = "doc_not_open";

/// The connection does not hold the document's editing lease.
pub const DOC_NOT_LEASED: &str = "doc_not_leased";

/// The document version differs from the expected version.
pub const DOC_VERSION_MISMATCH: &str = "doc_version_mismatch";

/// The edit conflicts with the working copy or open document.
pub const EDIT_CONFLICT: &str = "edit_conflict";

/// The range starts after it ends.
pub const INVALID_RANGE: &str = "invalid_range";

/// The daemon is already running the maximum number of searches.
pub const SEARCH_TOO_MANY: &str = "search_too_many";
