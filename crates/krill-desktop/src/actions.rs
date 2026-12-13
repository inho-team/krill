//! Terminal actions that run one at a time and wait for a reconnect to retry.
//!
//! Opening and closing terminals is a daemon round trip that may be cut by a lost connection.
//! Each action keeps its [`TerminalAction`], and with it the request ID, so a retry after the
//! reconnect replays the same launch and placement instead of starting a second shell.

use std::path::{Path, PathBuf};

use krill_client::Client;
use krill_client::ClientError;
use krill_client::layout::edit::{add_space, add_tab, close_pane, close_tab, split_pane};
use krill_client::layout::save::SaveError;
use krill_client::layout::terminal::{self, ShellSpec, TerminalAction};
use krill_client::layout::{EditError, PanePath};
use krill_client::watch::Phase;
use krill_protocol::api::TermId;
use krill_protocol::errors::REQUEST_UNCONFIRMED;
use krill_protocol::layout::{Layout, Node, SplitDir};

/// What a terminal action does to the layout.
#[derive(Clone, Debug, PartialEq)]
pub enum ActionKind {
    /// Adds tab `tab` with a new shell started in `cwd` to space `space`.
    NewTab {
        /// Space that receives the tab.
        space: String,
        /// Identifier chosen for the new tab, kept across retries.
        tab: String,
        /// Folder the shell starts in.
        cwd: PathBuf,
    },
    /// Splits a pane of tab `tab` and shows a new shell started in `cwd` in the new half.
    Split {
        /// Tab holding the pane.
        tab: String,
        /// The pane as the user saw it.
        pane: PaneRef,
        /// Direction of the split.
        dir: SplitDir,
        /// Folder the shell starts in.
        cwd: PathBuf,
    },
    /// Closes tab `tab`, or only one of its panes, and lets the daemon end their terminals.
    Close {
        /// Tab to close or to close a pane of.
        tab: String,
        /// The pane to close; `None` closes the whole tab.
        pane: Option<PaneRef>,
    },
}

/// A pane as the user saw it, so the edit can find it again after the tree moved.
#[derive(Clone, Debug, PartialEq)]
pub struct PaneRef {
    /// Position of the pane in the tab.
    pub path: PanePath,
    /// Terminal the pane showed.
    pub term: Option<TermId>,
    /// Tab tree at the time, which an empty pane needs to be found again.
    pub root: Node,
}

/// A terminal action waiting to run or to be retried.
#[derive(Debug)]
pub struct PendingAction {
    /// Request state shared by every attempt.
    pub action: TerminalAction,
    /// What the action does.
    pub kind: ActionKind,
}

impl PendingAction {
    /// Creates an action of `kind` with a fresh request ID.
    ///
    /// # Errors
    /// Returns [`EditError::Invalid`] if no randomness is available.
    pub fn new(kind: ActionKind) -> Result<Self, EditError> {
        Ok(Self {
            action: TerminalAction::new()?,
            kind,
        })
    }
}

/// What a finished attempt means for the queue.
#[derive(Debug)]
pub enum Outcome {
    /// The action took effect.
    Done,
    /// The daemon was unreachable or did not confirm; the action runs again after a reconnect.
    Retry(Box<PendingAction>),
    /// The action failed for good and is dropped.
    Failed,
}

/// The result of a terminal action that took effect.
#[derive(Clone, Debug, PartialEq)]
pub enum Finished {
    /// A shell was started and placed in tab `tab`.
    Opened {
        /// Tab that shows the shell.
        tab: String,
        /// The new terminal.
        term: TermId,
        /// The saved layout.
        layout: Layout,
    },
    /// Panes were removed.
    Closed {
        /// The saved layout.
        layout: Layout,
        /// Terminals the daemon is still ending.
        pending_closes: Vec<TermId>,
    },
}

/// Runs terminal actions one at a time and keeps a lost one for the next reconnect.
#[derive(Debug, Default)]
pub struct TerminalQueue {
    running: bool,
    retry: Option<PendingAction>,
    phase: Phase,
    /// The connection came back after `retry` was kept, so it may run now.
    due: bool,
    /// The connection dropped while the running action was in flight.
    interrupted: bool,
}

impl TerminalQueue {
    /// Marks an action as running; returns `false` while another one runs.
    pub fn try_start(&mut self) -> bool {
        if self.running {
            return false;
        }
        self.running = true;
        self.interrupted = false;
        true
    }

    /// Starts `fresh`, or the kept retry in its place, unless an action is running.
    ///
    /// A kept action may already have started a shell; running it first places that shell
    /// instead of leaving it outside every pane.
    pub fn start(&mut self, fresh: PendingAction) -> Option<PendingAction> {
        if !self.try_start() {
            return None;
        }
        self.due = false;
        Some(self.retry.take().unwrap_or(fresh))
    }

    /// Ends the running action with `outcome`.
    pub fn finish(&mut self, outcome: Outcome) {
        self.running = false;
        if let Outcome::Retry(pending) = outcome {
            self.retry = Some(*pending);
            // A reconnect that came while the action ran is the one it waits for.
            self.due = self.interrupted && self.phase == Phase::Live;
        }
    }

    /// Records the connection phase; a return from Reconnecting to Live makes the retry due.
    pub fn observe(&mut self, phase: Phase) {
        if self.running && phase == Phase::Reconnecting {
            self.interrupted = true;
        }
        if self.phase == Phase::Reconnecting && phase == Phase::Live && self.retry.is_some() {
            self.due = true;
        }
        self.phase = phase;
    }

    /// Starts the kept action once the connection is live again and nothing else runs.
    pub fn take_retry_on_live(&mut self) -> Option<PendingAction> {
        if !self.due || self.running || self.phase != Phase::Live {
            return None;
        }
        let retry = self.retry.take()?;
        self.due = false;
        self.running = true;
        self.interrupted = false;
        Some(retry)
    }
}

/// Returns whether `error` may have left the action half done, so it should run again.
///
/// The request ID makes a resend safe: the daemon replays a launch or placement it already made.
#[must_use]
pub fn is_retryable(error: &SaveError) -> bool {
    if error.is_unavailable() {
        return true;
    }
    match error {
        SaveError::Rpc(ClientError::Rpc(error)) => error.message == REQUEST_UNCONFIRMED,
        // The connection dropped before the reply, so the request may or may not have landed.
        SaveError::Rpc(ClientError::DaemonExited | ClientError::Io(_) | ClientError::Timeout) => {
            true
        }
        _ => false,
    }
}

/// Runs `pending` against `base` on `client`; blocks, so call it off the UI thread.
///
/// A new shell starts in the folder the action names: a login shell, `/bin/sh -l` when
/// `remote`.
///
/// # Errors
/// Returns the [`SaveError`] of the failed launch, placement or close; [`is_retryable`] tells
/// whether the same action should run again.
pub fn run(
    client: &Client,
    pending: &mut PendingAction,
    base: &Layout,
    remote: bool,
) -> Result<Finished, SaveError> {
    let action = &mut pending.action;
    match &pending.kind {
        ActionKind::NewTab { space, tab, cwd } => {
            let shell = ShellSpec::login(cwd.clone(), remote);
            let edit = |layout: &Layout, term| add_tab(space, Some(term), tab.clone())(layout);
            let (term, layout) = terminal::open_terminal(client, action, base, &shell, &edit)?;
            Ok(Finished::Opened {
                tab: tab.clone(),
                term,
                layout,
            })
        }
        ActionKind::Split {
            tab,
            pane,
            dir,
            cwd,
        } => {
            let shell = ShellSpec::login(cwd.clone(), remote);
            let edit = |layout: &Layout, term| {
                split_pane(
                    tab,
                    pane.path.clone(),
                    *dir,
                    pane.term,
                    Some(pane.root.clone()),
                    Some(term),
                )(layout)
            };
            let (term, layout) = terminal::open_terminal(client, action, base, &shell, &edit)?;
            Ok(Finished::Opened {
                tab: tab.clone(),
                term,
                layout,
            })
        }
        ActionKind::Close { tab, pane } => {
            let edit = |layout: &Layout| match pane {
                Some(pane) => {
                    close_pane(tab, pane.path.clone(), pane.term, Some(pane.root.clone()))(layout)
                }
                None => close_tab(tab)(layout),
            };
            let (layout, pending_closes) =
                terminal::close_with_layout(client, action, base, &edit)?;
            Ok(Finished::Closed {
                layout,
                pending_closes,
            })
        }
    }
}

/// Checks a typed space folder: it must be an absolute path.
///
/// # Errors
/// Returns the message shown under the field when the path is not absolute.
pub fn space_path(typed: &str) -> Result<&str, &'static str> {
    let path = typed.trim();
    if Path::new(path).is_absolute() {
        Ok(path)
    } else {
        Err("절대 경로를 입력하세요")
    }
}

/// Returns a space's name: the last part of its folder, or the whole path for a root.
#[must_use]
pub fn space_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .and_then(|name| name.to_str())
        .map_or_else(|| path.to_owned(), str::to_owned)
}

/// Builds the edit that adds a space for folder `path`, named after its last part.
///
/// # Errors
/// The returned edit fails with [`EditError::Invalid`] for a name or path out of bounds or when
/// the layout already has 64 spaces.
pub fn new_space(
    path: &str,
    id: String,
) -> impl Fn(&Layout) -> Result<Layout, EditError> + Send + 'static {
    // The edits borrow their arguments in their type, so the owned copies are lent per call.
    let (path, name) = (path.to_owned(), space_name(path));
    move |layout| add_space(&path, &name, id.clone(), None)(layout)
}

/// Describes a failed layout action to the user.
#[must_use]
pub fn error_message(error: &SaveError) -> String {
    match error {
        SaveError::Edit(EditError::Conflict) => {
            "레이아웃이 다른 곳에서 바뀌었습니다. 다시 시도하세요.".to_owned()
        }
        other => format!("작업에 실패했습니다: {other}"),
    }
}

/// Describes terminals a close left still ending, or `None` when there are none.
#[must_use]
pub fn pending_close_message(pending: &[TermId]) -> Option<String> {
    (!pending.is_empty()).then(|| format!("터미널 {}개가 아직 종료 중입니다", pending.len()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new_tab(request: &str) -> PendingAction {
        PendingAction {
            action: TerminalAction::resume(request.to_owned()).unwrap(),
            kind: ActionKind::NewTab {
                space: "s".to_owned(),
                tab: "t".to_owned(),
                cwd: "/tmp".into(),
            },
        }
    }

    #[test]
    fn queue_runs_one_action_at_a_time() {
        let mut queue = TerminalQueue::default();
        assert!(queue.try_start());
        assert!(!queue.try_start());
        assert!(queue.start(new_tab("b")).is_none());
        queue.finish(Outcome::Done);
        assert!(queue.try_start());
        queue.finish(Outcome::Done);
        let started = queue.start(new_tab("c")).unwrap();
        assert_eq!(started.action.request_id(), "c");
        assert!(!queue.try_start());
    }

    #[test]
    fn retry_kept_until_phase_returns_live() {
        let mut queue = TerminalQueue::default();
        queue.observe(Phase::Live);
        assert!(queue.try_start());
        queue.finish(Outcome::Retry(Box::new(new_tab("a"))));
        assert!(queue.take_retry_on_live().is_none());
        queue.observe(Phase::Reconnecting);
        assert!(queue.take_retry_on_live().is_none());
        queue.observe(Phase::Live);
        let retry = queue.take_retry_on_live().unwrap();
        assert_eq!(retry.action.request_id(), "a");
        assert!(!queue.try_start());
        queue.finish(Outcome::Done);
        assert!(queue.take_retry_on_live().is_none());
    }

    #[test]
    fn retry_waits_for_running_action_and_replaces_new_one() {
        let mut queue = TerminalQueue::default();
        queue.observe(Phase::Live);
        assert!(queue.try_start());
        queue.finish(Outcome::Retry(Box::new(new_tab("a"))));
        assert!(queue.try_start());
        queue.observe(Phase::Reconnecting);
        queue.observe(Phase::Live);
        assert!(queue.take_retry_on_live().is_none());
        queue.finish(Outcome::Done);
        assert_eq!(queue.take_retry_on_live().unwrap().action.request_id(), "a");
        queue.finish(Outcome::Retry(Box::new(new_tab("a"))));
        let started = queue.start(new_tab("b")).unwrap();
        assert_eq!(started.action.request_id(), "a");
    }

    #[test]
    fn failed_action_is_not_retried() {
        let mut queue = TerminalQueue::default();
        queue.observe(Phase::Live);
        assert!(queue.start(new_tab("a")).is_some());
        queue.finish(Outcome::Failed);
        queue.observe(Phase::Reconnecting);
        queue.observe(Phase::Live);
        assert!(queue.take_retry_on_live().is_none());
        let started = queue.start(new_tab("b")).unwrap();
        assert_eq!(started.action.request_id(), "b");
    }

    #[test]
    fn space_path_needs_absolute_path_and_names_last_part() {
        assert_eq!(space_path("  /srv/app "), Ok("/srv/app"));
        assert_eq!(space_path("app"), Err("절대 경로를 입력하세요"));
        assert_eq!(space_name("/srv/app"), "app");
        assert_eq!(space_name("/"), "/");
    }

    #[test]
    fn lost_or_unconfirmed_requests_are_retryable() {
        use krill_protocol::rpc::RpcError;
        let rpc = |code, message: &str| {
            SaveError::Rpc(ClientError::Rpc(RpcError {
                code,
                message: message.to_owned(),
                data: None,
            }))
        };
        assert!(is_retryable(&SaveError::Rpc(ClientError::Unavailable)));
        assert!(is_retryable(&SaveError::Rpc(ClientError::DaemonExited)));
        assert!(is_retryable(&rpc(-32000, REQUEST_UNCONFIRMED)));
        assert!(!is_retryable(&rpc(-32602, "invalid params")));
        assert!(!is_retryable(&SaveError::Edit(EditError::Conflict)));
        assert_eq!(
            pending_close_message(&[3, 4]).as_deref(),
            Some("터미널 2개가 아직 종료 중입니다")
        );
        assert_eq!(pending_close_message(&[]), None);
    }

    #[test]
    fn action_cut_by_reconnect_retries_once_live() {
        let mut queue = TerminalQueue::default();
        queue.observe(Phase::Live);
        assert!(queue.try_start());
        queue.observe(Phase::Reconnecting);
        queue.observe(Phase::Live);
        queue.finish(Outcome::Retry(Box::new(new_tab("a"))));
        let retry = queue.take_retry_on_live().unwrap();
        // The retry fails again without a reconnect, so it waits for the next one.
        queue.finish(Outcome::Retry(Box::new(retry)));
        assert!(queue.take_retry_on_live().is_none());
    }
}
