//! Layout actions that open or close terminals together with their panes.
//!
//! Each action owns one request ID. The daemon uses it both as the `term.run_idempotent` key and
//! as the `layout.terminal_set` receipt, so resending the same action after a lost reply neither
//! starts a second shell nor writes the layout twice.

use std::path::PathBuf;

use krill_protocol::api::{
    self, Empty, IdempotentRunParams, KillParams, LsResult, RmParams, RunParams, RunResult, TermId,
    TermState, TermWaitParams, TermWaitResult, WaitFor,
};
use krill_protocol::errors::{self, REQUEST_UNCONFIRMED};
use krill_protocol::layout::{
    LAYOUT_GET, LAYOUT_TERMINAL_SET, Layout, LayoutSetParams, TerminalLayoutResult,
    TerminalLayoutSetParams,
};
use krill_protocol::rpc::RpcError;

use super::save::{RPC_TIMEOUT, SaveError, is_stale};
use super::{EditError, new_request_id};
use crate::connect::{Client, ClientError};

/// Signal sent to a shell that could not be placed; it matches the CLI's terminal close.
const HANGUP_SIGNAL: i32 = 1;
/// Time a discarded shell gets to exit after the hangup.
const EXIT_WAIT_MS: u64 = 2000;
/// Invalid-parameter RPC code; the daemon rejected the placement itself.
const INVALID_PARAMS: i32 = -32602;
/// Longest request ID the daemon accepts.
const MAX_REQUEST_ID_BYTES: usize = 64;
/// Method-not-found RPC code; the daemon cannot place terminals at all.
const METHOD_NOT_FOUND: i32 = -32601;

/// One user action that places or removes terminals, kept across retries.
#[derive(Debug)]
pub struct TerminalAction {
    request_id: String,
    terminal: Option<TermId>,
    request: Option<TerminalLayoutSetParams>,
}

impl TerminalAction {
    /// Creates an action with a fresh request ID and nothing launched or sent yet.
    ///
    /// # Errors
    ///
    /// Returns [`EditError::Invalid`] if no randomness is available.
    pub fn new() -> Result<Self, EditError> {
        Ok(Self {
            request_id: new_request_id()?,
            terminal: None,
            request: None,
        })
    }

    /// Resumes an action whose request ID was kept, such as after the client lost its state.
    ///
    /// The daemon replays the launch and placement already made under this ID, so the
    /// resumed action reuses that terminal instead of starting another.
    ///
    /// # Errors
    ///
    /// Returns [`EditError::Invalid`] if the ID is empty or longer than 64 bytes.
    pub fn resume(request_id: String) -> Result<Self, EditError> {
        if request_id.is_empty() || request_id.len() > MAX_REQUEST_ID_BYTES {
            return Err(EditError::Invalid("요청 ID가 올바르지 않습니다"));
        }
        Ok(Self {
            request_id,
            terminal: None,
            request: None,
        })
    }

    /// Returns the request ID shared by every attempt of this action.
    pub fn request_id(&self) -> &str {
        &self.request_id
    }
}

/// Program, folder, and initial size of a new shell.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ShellSpec {
    /// Executable followed by its arguments.
    pub argv: Vec<String>,
    /// Working directory, normally the space's folder.
    pub cwd: PathBuf,
    /// Width in columns.
    pub cols: u16,
    /// Height in rows.
    pub rows: u16,
}

impl ShellSpec {
    /// Describes an 80x24 login shell started in `cwd`.
    ///
    /// For a local daemon the shell is `$SHELL -l` (`/bin/sh -l` when unset) or, on Windows,
    /// `%COMSPEC%` (`cmd.exe` when unset). A `remote` daemon runs on another host whose shell
    /// this client cannot see, so it always gets `/bin/sh -l`.
    pub fn login(cwd: PathBuf, remote: bool) -> Self {
        let argv = if remote {
            vec!["/bin/sh".to_owned(), "-l".to_owned()]
        } else {
            local_shell()
        };
        Self {
            argv,
            cwd,
            cols: 80,
            rows: 24,
        }
    }
}

#[cfg(windows)]
fn local_shell() -> Vec<String> {
    let shell = std::env::var("COMSPEC")
        .ok()
        .filter(|shell| !shell.is_empty())
        .unwrap_or_else(|| "cmd.exe".to_owned());
    vec![shell]
}

#[cfg(not(windows))]
fn local_shell() -> Vec<String> {
    let shell = std::env::var("SHELL")
        .ok()
        .filter(|shell| !shell.is_empty())
        .unwrap_or_else(|| "/bin/sh".to_owned());
    vec![shell, "-l".to_owned()]
}

/// Starts a shell once for `action` and places it in the layout with `edit`.
///
/// The shell is launched only on the first call; later calls with the same action reuse it and
/// resend the same placement, which the daemon replays. A stale revision reads the layout once
/// and builds a new placement. When the placement is rejected for good, a shell the layout does
/// not show is discarded before the error is returned, and the action should not be retried.
///
/// # Errors
///
/// Returns [`SaveError::Edit`] if `edit` fails or the revision is stale twice
/// ([`EditError::Conflict`]), and [`SaveError::Rpc`] if the launch or placement fails. An
/// unavailable daemon or a `request_unconfirmed` launch can be retried with the same action.
/// If the rejected terminal cannot be removed either, the placement error is wrapped in
/// [`SaveError::Unplaced`], which names the terminal still running outside every pane.
pub fn open_terminal(
    client: &Client,
    action: &mut TerminalAction,
    base: &Layout,
    shell: &ShellSpec,
    edit: &dyn Fn(&Layout, TermId) -> Result<Layout, EditError>,
) -> Result<(TermId, Layout), SaveError> {
    let id = if let Some(id) = action.terminal {
        id
    } else {
        let id = launch(client, &action.request_id, shell)?;
        action.terminal = Some(id);
        id
    };
    match save(client, action, base, &|layout| edit(layout, id), Some(id)) {
        Ok(saved) => Ok((id, saved.layout)),
        Err(error) if is_final(&error) => match discard_unplaced(client, id) {
            Ok(()) => Err(error),
            Err(cleanup) => Err(SaveError::Unplaced {
                error: Box::new(error),
                cleanup: Box::new(cleanup),
                terminal: id,
            }),
        },
        Err(error) => Err(error),
    }
}

/// Saves an edit that removes panes and lets the daemon close the terminals they showed.
///
/// An edit that leaves the layout equal sends nothing. Retrying with the same action resends the
/// same request; a stale revision reads the layout once and builds a new request.
///
/// # Errors
///
/// Returns [`SaveError::Edit`] if `edit` fails or the revision is stale twice
/// ([`EditError::Conflict`]), and [`SaveError::Rpc`] for any other daemon failure.
pub fn close_with_layout(
    client: &Client,
    action: &mut TerminalAction,
    base: &Layout,
    edit: &dyn Fn(&Layout) -> Result<Layout, EditError>,
) -> Result<(Layout, Vec<TermId>), SaveError> {
    let saved = save(client, action, base, edit, None)?;
    Ok((saved.layout, saved.pending_closes))
}

/// Ends and removes terminal `id` unless the latest layout shows it.
///
/// A running terminal gets SIGHUP and two seconds to exit before it is removed.
///
/// # Errors
///
/// Returns [`SaveError::Rpc`] if a daemon call fails, and [`SaveError::NotExited`] if the
/// terminal does not exit in time; the terminal is then left running.
pub fn discard_unplaced(client: &Client, id: TermId) -> Result<(), SaveError> {
    let latest: Layout = client.call_with_timeout(LAYOUT_GET, &Empty {}, RPC_TIMEOUT)?;
    if latest.terminals().contains(&id) {
        return Ok(());
    }
    let Some(state) = term_state(client, id)? else {
        return Ok(());
    };
    if state != TermState::Exited {
        let kill = KillParams {
            id,
            signal: Some(HANGUP_SIGNAL),
        };
        let _: Empty = client.call_with_timeout(api::KILL, &kill, RPC_TIMEOUT)?;
        let wait = TermWaitParams {
            id,
            r#for: WaitFor::Exit,
            timeout_ms: Some(EXIT_WAIT_MS),
        };
        // The daemon reports an expired wait as a `timeout` error rather than `satisfied: false`.
        match client.call_with_timeout::<_, TermWaitResult>(api::TERM_WAIT, &wait, RPC_TIMEOUT) {
            Ok(waited) if waited.satisfied => {}
            Ok(_) => return Err(SaveError::NotExited(id)),
            Err(ClientError::Rpc(error)) if error.message == errors::TIMEOUT => {
                return Err(SaveError::NotExited(id));
            }
            Err(error) => return Err(error.into()),
        }
    }
    let _: Empty = client.call_with_timeout(api::RM, &RmParams { id }, RPC_TIMEOUT)?;
    Ok(())
}

fn launch(client: &Client, request_id: &str, shell: &ShellSpec) -> Result<TermId, SaveError> {
    let params = IdempotentRunParams {
        run: RunParams {
            request_id: Some(request_id.to_owned()),
            argv: shell.argv.clone(),
            cwd: shell.cwd.clone(),
            env: vec![("TERM".to_owned(), "xterm-256color".to_owned())],
            label: None,
            agent: None,
            cols: shell.cols,
            rows: shell.rows,
        },
        reconcile_registration: true,
    };
    match client.call_with_timeout::<_, RunResult>(api::TERM_RUN_IDEMPOTENT, &params, RPC_TIMEOUT) {
        Ok(result) => Ok(result.id),
        Err(ClientError::Rpc(error)) => match unconfirmed_terminal(&error) {
            Some(id) if term_state(client, id)? == Some(TermState::Running) => Ok(id),
            _ => Err(SaveError::Rpc(ClientError::Rpc(error))),
        },
        Err(error) => Err(error.into()),
    }
}

fn unconfirmed_terminal(error: &RpcError) -> Option<TermId> {
    if error.message != REQUEST_UNCONFIRMED {
        return None;
    }
    let id = error.data.as_ref()?.get("terminal")?.as_u64()?;
    TermId::try_from(id).ok()
}

fn term_state(client: &Client, id: TermId) -> Result<Option<TermState>, SaveError> {
    let list: LsResult = client.call_with_timeout(api::LS, &Empty {}, RPC_TIMEOUT)?;
    Ok(list
        .terms
        .iter()
        .find(|term| term.id == id)
        .map(|term| term.state))
}

fn save(
    client: &Client,
    action: &mut TerminalAction,
    base: &Layout,
    edit: &dyn Fn(&Layout) -> Result<Layout, EditError>,
    terminal: Option<TermId>,
) -> Result<TerminalLayoutResult, SaveError> {
    match send(client, action, base, edit, terminal) {
        Err(SaveError::Rpc(error)) if is_stale(&error) => {
            let fresh: Layout = client.call_with_timeout(LAYOUT_GET, &Empty {}, RPC_TIMEOUT)?;
            match send(client, action, &fresh, edit, terminal) {
                Err(SaveError::Rpc(error)) if is_stale(&error) => {
                    Err(SaveError::Edit(EditError::Conflict))
                }
                other => other,
            }
        }
        other => other,
    }
}

fn send(
    client: &Client,
    action: &mut TerminalAction,
    base: &Layout,
    edit: &dyn Fn(&Layout) -> Result<Layout, EditError>,
    terminal: Option<TermId>,
) -> Result<TerminalLayoutResult, SaveError> {
    let request = if let Some(request) = action.request.take() {
        request
    } else {
        let edited = edit(base)?;
        // Placing a terminal always changes the layout, so only a close can be a no-op.
        if terminal.is_none() && edited == *base {
            return Ok(TerminalLayoutResult {
                layout: base.clone(),
                pending_closes: Vec::new(),
            });
        }
        TerminalLayoutSetParams {
            layout: LayoutSetParams {
                expect_rev: base.rev,
                spaces: edited.spaces,
            },
            request_id: action.request_id.clone(),
            terminal,
        }
    };
    let result = client.call_with_timeout(LAYOUT_TERMINAL_SET, &request, RPC_TIMEOUT);
    // A stale revision is the only answer that proves the request was not applied, so it is
    // the only one that lets the next attempt build a new request.
    if !matches!(&result, Err(error) if is_stale(error)) {
        action.request = Some(request);
    }
    Ok(result?)
}

fn is_final(error: &SaveError) -> bool {
    match error {
        SaveError::Edit(_) => true,
        SaveError::Rpc(ClientError::Rpc(error)) => {
            matches!(error.code, INVALID_PARAMS | METHOD_NOT_FOUND)
        }
        SaveError::Rpc(_) | SaveError::NotExited(_) | SaveError::Unplaced { .. } => false,
    }
}

#[cfg(test)]
mod tests {
    use super::ShellSpec;

    #[test]
    fn remote_login_uses_posix_shell() {
        let shell = ShellSpec::login("/srv".into(), true);
        assert_eq!(shell.argv, ["/bin/sh", "-l"]);
        assert_eq!((shell.cols, shell.rows), (80, 24));
        assert_eq!(shell.cwd, std::path::Path::new("/srv"));
    }
}
