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

/// The terminal input queue rejected the whole request.
pub const TERMINAL_INPUT_QUEUE_FULL: &str = "terminal_input_queue_full";

/// The terminal closed its input before accepting any bytes.
pub const TERMINAL_INPUT_CLOSED: &str = "terminal_input_closed";

/// Writing terminal input failed, possibly after writing a prefix.
pub const TERMINAL_INPUT_WRITE_FAILED: &str = "terminal_input_write_failed";

/// The terminal input request may have written bytes before losing its receipt.
pub const TERMINAL_INPUT_UNCONFIRMED: &str = "terminal_input_unconfirmed";

/// The selector matches multiple resources.
pub const SELECTOR_AMBIGUOUS: &str = "selector_ambiguous";

/// The request identifier was reused with different input.
pub const REQUEST_CONFLICT: &str = "request_conflict";

/// The request may have taken effect before its outcome could be stored.
pub const REQUEST_UNCONFIRMED: &str = "request_unconfirmed";
/// A replay-only request has no receipt on the selected target.
pub const REQUEST_RECEIPT_MISSING: &str = "request_receipt_missing";

/// A fenced task must be assigned to a separate worktree.
pub const FENCE_REQUIRES_WORKTREE: &str = "fence_requires_worktree";

/// A protected contract path has uncommitted changes.
pub const CONTRACT_DIRTY: &str = "contract_dirty";

/// The task must be taken over or retried in a higher slot.
pub const HANDOVER_REQUIRED: &str = "handover_required";

/// The dispatch cannot be retried in a higher slot.
pub const PROMOTE_UNAVAILABLE: &str = "promote_unavailable";

/// The run already has an open decision.
pub const DECISION_OPEN: &str = "decision_open";

/// The decision no longer accepts changes.
pub const DECISION_CLOSED: &str = "decision_closed";
/// An answer was based on a different version of the decision bundle.
pub const DECISION_CONFLICT: &str = "decision_conflict";
/// A client omitted the version it observed when composing an answer.
pub const DECISION_VERSION_REQUIRED: &str = "decision_version_required";

/// The caller may not answer this decision.
pub const DECISION_FORBIDDEN: &str = "decision_forbidden";

/// The caller may not change fence settings.
pub const FENCE_FORBIDDEN: &str = "fence_forbidden";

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

/// Another Git write is running in the same repository.
pub const GIT_BUSY: &str = "git_busy";

/// No changes are staged.
pub const NOTHING_TO_COMMIT: &str = "nothing_to_commit";

/// The branch has no upstream or has commits the upstream lacks.
pub const BRANCH_NOT_PUSHED: &str = "branch_not_pushed";

/// A cherry-pick, revert, merge, or rebase is stopped in the worktree.
pub const OPERATION_IN_PROGRESS: &str = "operation_in_progress";

/// The GitHub CLI was not found.
pub const GH_UNAVAILABLE: &str = "gh_unavailable";

/// The GitHub CLI is not signed in.
pub const GH_AUTH: &str = "gh_auth";

/// The remote is not hosted on github.com.
pub const UNSUPPORTED_FORGE: &str = "unsupported_forge";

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

/// This operation must run on the curator, whose name is returned in error data.
pub const WIKI_NOT_CURATOR: &str = "wiki_not_curator";
/// Wiki sharing is disabled.
pub const WIKI_SHARE_OFF: &str = "wiki_share_off";
/// An outstanding batch must be settled or explicitly dropped.
pub const WIKI_SHARE_PENDING_BATCH: &str = "wiki_share_pending_batch";
/// Existing wiki branches make the shared branch ambiguous.
pub const WIKI_BRANCH_AMBIGUOUS: &str = "wiki_branch_ambiguous";
/// The proposed curator has no secretary bot.
pub const WIKI_CURATOR_NO_SECRETARY: &str = "wiki_curator_no_secretary";
/// The current curator is still reachable.
pub const WIKI_CURATOR_REACHABLE: &str = "wiki_curator_reachable";
/// The requested host is unknown.
pub const HOST_NOT_FOUND: &str = "host_not_found";
/// The roster already contains the maximum number of participating hosts.
pub const HOST_LIMIT: &str = "host_limit";
/// The pairing offer belongs to a different peer role.
pub const HOST_OFFER_ROLE: &str = "host_offer_role";
/// The system Git is older than the version required by the operation.
pub const GIT_TOO_OLD: &str = "git_too_old";

/// The bot name is invalid or reserved.
pub const BOT_NAME_INVALID: &str = "bot_name_invalid";

/// A bot with this name already exists.
pub const BOT_EXISTS: &str = "bot_exists";

/// The bot does not exist.
pub const BOT_NOT_FOUND: &str = "bot_not_found";

/// A secretary bot already exists.
pub const SECRETARY_EXISTS: &str = "secretary_exists";

/// The ticket does not exist.
pub const TICKET_NOT_FOUND: &str = "ticket_not_found";

/// The caller may not change this ticket.
pub const TICKET_FORBIDDEN: &str = "ticket_forbidden";

/// A blocked ticket needs a reason.
pub const BLOCKED_REASON_REQUIRED: &str = "blocked_reason_required";

/// The ticket arguments are invalid.
pub const TICKET_INVALID: &str = "ticket_invalid";

/// The agenda entry does not exist.
pub const AGENDA_NOT_FOUND: &str = "agenda_not_found";

/// The agenda arguments are invalid.
pub const AGENDA_INVALID: &str = "agenda_invalid";

/// The inbox item does not exist.
pub const INBOX_NOT_FOUND: &str = "inbox_not_found";

/// The job schedule text is invalid.
pub const SCHEDULE_INVALID: &str = "schedule_invalid";

/// The job does not exist.
pub const JOB_NOT_FOUND: &str = "job_not_found";

/// The caller may not change this job.
pub const JOB_FORBIDDEN: &str = "job_forbidden";

/// The caller may not message this bot.
pub const BOT_SEND_FORBIDDEN: &str = "bot_send_forbidden";

/// The caller may not notify the user.
pub const NOTIFY_FORBIDDEN: &str = "notify_forbidden";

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
/// A ranked file search was superseded or its connection closed.
pub const SEARCH_CANCELLED: &str = "search_cancelled";

/// The requested language server is unavailable.
pub const LSP_UNAVAILABLE: &str = "lsp_unavailable";

/// No executable was found for the language server.
pub const LSP_NOT_INSTALLED: &str = "lsp_not_installed";

/// The language server request failed.
pub const LSP_ERROR: &str = "lsp_error";

/// The language server request was cancelled.
pub const LSP_CANCELLED: &str = "lsp_cancelled";
