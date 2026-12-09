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

/// A wiki change batch is already waiting for review.
pub const WIKI_BATCH_PENDING: &str = "wiki_batch_pending";

/// The wiki change batch does not exist.
pub const WIKI_BATCH_NOT_FOUND: &str = "wiki_batch_not_found";

/// The wiki change batch was already applied or rejected.
pub const WIKI_BATCH_CLOSED: &str = "wiki_batch_closed";

/// The wiki source is malformed or unsupported.
pub const WIKI_SOURCE_INVALID: &str = "wiki_source_invalid";

/// The wiki note has no content.
pub const WIKI_NOTE_EMPTY: &str = "wiki_note_empty";

/// A wiki filesystem operation failed.
pub const WIKI_IO: &str = "wiki_io";

/// The wiki page path is invalid.
pub const WIKI_PATH_INVALID: &str = "wiki_path_invalid";

/// A wiki page changed since the batch was proposed.
pub const WIKI_CONFLICT: &str = "wiki_conflict";

/// The wiki input exceeds the size limit.
pub const WIKI_TOO_LARGE: &str = "wiki_too_large";

/// The wiki search index failed.
pub const WIKI_INDEX: &str = "wiki_index";

/// The caller may not perform this wiki operation.
pub const WIKI_FORBIDDEN: &str = "wiki_forbidden";
