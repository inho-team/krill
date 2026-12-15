//! Right panel: Git, files, tickets, search, and the wiki.
//!
//! The panel owns a second event subscription on the workspace's connection,
//! read on its own thread like chat in [`crate::chat_view`], and keeps only the
//! Git, Files, and ticket events. `git.watch_status` and `fs.watch` are per
//! connection, so the daemon reports outside changes on that subscription too.
//! Git writes and jobs live in the `git` submodule; Git drawing lives in `view`,
//! the Files and Tickets tabs in `files`, `tickets`, and `side_view`, and the
//! Wiki tab in `wiki` and `wiki_list`; wiki events on the same subscription
//! refresh it.

mod files;
mod git;
mod history;
mod history_view;
mod search;
mod side_view;
mod tickets;
mod view;
mod wiki;
mod wiki_list;

use std::sync::Arc;
use std::thread;
use std::time::Duration;

use futures::StreamExt;
use futures::channel::mpsc::{UnboundedReceiver, UnboundedSender, unbounded};
use gpui::{AppContext, AsyncApp, Context, Entity, EventEmitter, Subscription, WeakEntity};
use krill_client::{Client, ClientError, events::EventLines};
use krill_protocol::api::{Event, NOT_A_REPOSITORY};
use krill_protocol::fs::FS_WATCH;
use krill_protocol::git::{
    GIT_DIFF, GIT_PR, GIT_STATUS, GIT_WATCH_STATUS, GitDiff, GitDiffParams, GitStatus,
    GitStatusParams, GitWatchParams, GitWatchResult, PrResult, PullRequest,
};
use serde_json::Value;

use crate::git_panel;
use crate::search_panel;
use crate::text;
use crate::text_field::{FieldEvent, TextField};

/// How long opening the event subscription may take.
const OPEN_TIMEOUT: Duration = Duration::from_secs(10);
/// How long one Git request may take; `git.pr` runs the GitHub CLI.
const CALL_TIMEOUT: Duration = Duration::from_secs(60);

/// A message from the subscription thread.
enum Feed {
    /// The subscription is open; keeping it lets the panel close it.
    Opened(Arc<EventLines>),
    /// A worktree's status changed.
    Changed(String),
    /// A git job finished.
    Job(u64),
    /// The daemon could not watch every path of a worktree.
    Incomplete(String),
    /// Listed directories changed outside the panel.
    Files {
        root: String,
        paths: Vec<String>,
        overflow: bool,
    },
    /// A ticket changed.
    Ticket,
    /// The wiki changed; `true` when pages may differ (a batch applied or a sync).
    Wiki(bool),
    /// A batch of project search matches.
    SearchHits(u64, search_panel::Batch),
    /// The daemon dropped events for this subscriber.
    Missed,
    /// The subscription could not open or ended, with the reason.
    Ended(String),
}

/// What the panel knows about the worktree's status.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Load {
    /// No terminal with a known folder has focus.
    Idle,
    /// The first status of this folder is being read.
    Loading,
    /// The latest status.
    Ready(GitStatus),
    /// The folder is not in a Git worktree.
    Outside,
    /// The status could not be read.
    Failed(String),
}

/// The current branch's pull request.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Pr {
    Unknown,
    Loading,
    None,
    Open(PullRequest),
    Failed(String),
}

/// The panel's top-level tab.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum Tab {
    #[default]
    Git,
    Files,
    Tickets,
    Search,
    Wiki,
}

/// What the Git panel lists.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum View {
    #[default]
    Changes,
    History,
}

/// Whether a status read runs, and whether another is wanted after it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Reading {
    Idle,
    Running,
    Again,
}

/// A file diff shown under the changes.
struct Diff {
    file: String,
    staged: bool,
    state: DiffState,
}

enum DiffState {
    Loading,
    Ready(GitDiff),
    Failed(String),
}

/// A line under the header reporting the last action.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Notice {
    text: String,
    error: bool,
}

/// What the panel tells the window that holds it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PanelEvent {
    /// The shown worktree is on another branch now, so branch labels elsewhere are stale.
    BranchChanged,
    /// The user picked an unchanged file in the Files tab; the full daemon path.
    OpenFile(String),
    /// The user picked a search result: the full daemon path and the match.
    OpenAt {
        /// Absolute path on the daemon's machine.
        path: String,
        /// The match to scroll to and select.
        jump: crate::file_view::Jump,
    },
    /// The user picked a wiki page to read.
    OpenWiki {
        /// The page to open.
        page: crate::wiki::PageRef,
        /// Its title, until the page is read.
        title: String,
    },
    /// Wiki pages may have changed, so open page tabs read again.
    WikiChanged,
    /// The user wants to review this wiki batch in the Inbox.
    ReviewBatch(i64),
}

/// The Git panel.
pub struct Panel {
    client: Arc<Client>,
    lines: Option<Arc<EventLines>>,
    /// Folder of the focused terminal.
    cwd: Option<String>,
    /// Bumped when the folder changes, so replies about the old one are dropped.
    run: u64,
    status: Load,
    reading: Reading,
    /// Worktree root the daemon watches for this connection.
    watched: Option<String>,
    incomplete: bool,
    pr: Pr,
    diff: Option<Diff>,
    notice: Option<Notice>,
    message: Entity<TextField>,
    /// The job running on this worktree; one at a time, like mobile.
    job: Option<git::Running>,
    /// Whether a stage, unstage, or sequence request runs.
    busy: bool,
    /// Whether the next press of the abort button aborts.
    confirm_abort: bool,
    pr_form: Option<git::PrForm>,
    tab: Tab,
    view: View,
    history: history::History,
    files: files::Files,
    tickets: tickets::Tickets,
    /// The Search tab, once it has been shown.
    search: Option<search::SearchTab>,
    /// The Wiki tab, once it has been shown.
    wiki: Option<wiki::WikiTab>,
    _message: Subscription,
}

impl Panel {
    /// Opens the panel's event subscription on `client`.
    pub fn new(client: Arc<Client>, cx: &mut Context<'_, Self>) -> Self {
        let message = cx.new(|cx| {
            TextField::new("", cx)
                .with_placeholder(text::panel::COMMIT_PLACEHOLDER.get().to_owned())
                .multiline()
        });
        let subscription = cx.subscribe(&message, |this, _, event: &FieldEvent, cx| {
            if matches!(event, FieldEvent::Submit(_)) {
                this.commit(false, cx);
            }
        });
        let mut panel = Self {
            client,
            lines: None,
            cwd: None,
            run: 0,
            status: Load::Idle,
            reading: Reading::Idle,
            watched: None,
            incomplete: false,
            pr: Pr::Unknown,
            diff: None,
            notice: None,
            message,
            job: None,
            busy: false,
            confirm_abort: false,
            pr_form: None,
            tab: Tab::Git,
            view: View::Changes,
            history: history::History::default(),
            files: files::Files::default(),
            tickets: tickets::Tickets::default(),
            search: None,
            wiki: None,
            _message: subscription,
        };
        panel.subscribe(cx);
        panel
    }

    fn subscribe(&mut self, cx: &mut Context<'_, Self>) {
        let (sender, receiver) = unbounded();
        let client = Arc::clone(&self.client);
        let spawned = thread::Builder::new()
            .name("krill-desktop-panel".into())
            .spawn(move || read(&client, &sender));
        if let Err(error) = spawned {
            self.notice = Some(Notice {
                text: text::panel::watch_open_failed(error),
                error: true,
            });
            return;
        }
        cx.spawn(async move |this, cx| receive(this, receiver, cx).await)
            .detach();
    }

    /// Shows the worktree of folder `cwd`, or nothing.
    pub fn target(&mut self, cwd: Option<String>, cx: &mut Context<'_, Self>) {
        if self.cwd == cwd {
            return;
        }
        self.cwd = cwd;
        self.run += 1;
        self.status = if self.cwd.is_some() {
            Load::Loading
        } else {
            Load::Idle
        };
        self.reading = Reading::Idle;
        self.pr = Pr::Unknown;
        self.diff = None;
        self.pr_form = None;
        self.confirm_abort = false;
        self.history = history::History::default();
        if self.tab == Tab::Files {
            self.sync_files(cx);
        }
        self.refresh(cx);
        cx.notify();
    }

    /// Shows top-level tab `tab`.
    fn show_tab(&mut self, tab: Tab, cx: &mut Context<'_, Self>) {
        if self.tab == tab {
            return;
        }
        if self.tab == Tab::Files {
            self.release_files(cx);
        }
        // A result belongs to the tab it happened in.
        self.notice = None;
        self.tab = tab;
        match tab {
            Tab::Files => self.sync_files(cx),
            Tab::Tickets => self.load_tickets(cx),
            Tab::Search => {
                let _field = self.ensure_search(cx);
            }
            Tab::Wiki => {
                self.ensure_wiki(cx);
                self.load_wiki(cx);
            }
            Tab::Git => {}
        }
        cx.notify();
    }

    /// The worktree root shown now.
    fn root(&self) -> Option<&str> {
        match &self.status {
            Load::Ready(status) => Some(&status.root),
            _ => None,
        }
    }

    /// Reads the status again; a read already running is followed by one more.
    fn refresh(&mut self, cx: &mut Context<'_, Self>) {
        let Some(path) = self.cwd.clone() else {
            return;
        };
        if self.reading != Reading::Idle {
            self.reading = Reading::Again;
            return;
        }
        self.reading = Reading::Running;
        let run = self.run;
        self.call(
            GIT_STATUS,
            serde_json::to_value(GitStatusParams { path }),
            serde_json::from_value,
            cx,
            move |this, result: Result<GitStatus, ClientError>, cx| {
                if this.run == run {
                    this.read_status(result, cx);
                }
            },
        );
    }

    fn read_status(&mut self, result: Result<GitStatus, ClientError>, cx: &mut Context<'_, Self>) {
        if branch_moved(&self.status, &result) {
            cx.emit(PanelEvent::BranchChanged);
        }
        let again = self.reading == Reading::Again;
        self.reading = Reading::Idle;
        self.status = match result {
            Ok(status) => Load::Ready(status),
            Err(ClientError::Rpc(error)) if error.code == NOT_A_REPOSITORY => Load::Outside,
            // A refresh that fails keeps the status already shown.
            Err(error) if matches!(self.status, Load::Ready(_)) => {
                self.say(git_panel::error_text(&error), true);
                self.status.clone()
            }
            Err(error) => Load::Failed(git_panel::error_text(&error)),
        };
        if let Load::Ready(status) = &self.status {
            let root = status.root.clone();
            if self.watched.as_deref() != Some(root.as_str()) {
                self.watch(root, cx);
            }
            if self.pr == Pr::Unknown {
                self.load_pr(cx);
            }
            if self.view == View::History && !self.history.asked {
                self.reload_history(cx);
            }
        }
        if self.tab == Tab::Files {
            self.sync_files(cx);
        }
        // A search follows the worktree shown.
        self.search_changed(false, cx);
        self.reload_diff(cx);
        if again {
            self.refresh(cx);
        }
        cx.notify();
    }

    /// Asks the daemon to report outside changes to `root` on this connection.
    fn watch(&mut self, root: String, cx: &mut Context<'_, Self>) {
        self.watched = Some(root.clone());
        self.incomplete = false;
        self.call(
            GIT_WATCH_STATUS,
            serde_json::to_value(GitWatchParams { root: Some(root) }),
            serde_json::from_value,
            cx,
            |this, result: Result<GitWatchResult, ClientError>, cx| {
                // Without the watch the panel still updates after its own writes and on refresh.
                this.incomplete = result.map_or(true, |watch| watch.incomplete);
                cx.notify();
            },
        );
    }

    fn load_pr(&mut self, cx: &mut Context<'_, Self>) {
        let Some(path) = self.root().map(str::to_owned) else {
            return;
        };
        self.pr = Pr::Loading;
        let run = self.run;
        self.call(
            GIT_PR,
            serde_json::to_value(GitStatusParams { path }),
            serde_json::from_value,
            cx,
            move |this, result: Result<PrResult, ClientError>, cx| {
                if this.run == run {
                    this.pr = match result {
                        Ok(PrResult { pr: Some(pr) }) => Pr::Open(pr),
                        Ok(PrResult { pr: None }) => Pr::None,
                        Err(error) => Pr::Failed(git_panel::error_text(&error)),
                    };
                    cx.notify();
                }
            },
        );
    }

    /// Shows the diff of `file`, or hides it when it is already shown.
    fn show_diff(&mut self, file: String, staged: bool, cx: &mut Context<'_, Self>) {
        let same = self
            .diff
            .as_ref()
            .is_some_and(|diff| diff.file == file && diff.staged == staged);
        if same {
            self.diff = None;
            cx.notify();
            return;
        }
        self.diff = Some(Diff {
            file,
            staged,
            state: DiffState::Loading,
        });
        self.reload_diff(cx);
        cx.notify();
    }

    fn reload_diff(&mut self, cx: &mut Context<'_, Self>) {
        let (Some(path), Some(diff)) = (self.root().map(str::to_owned), self.diff.as_ref()) else {
            return;
        };
        let (file, staged) = (diff.file.clone(), diff.staged);
        let params = GitDiffParams {
            path,
            file: file.clone(),
            staged,
        };
        self.call(
            GIT_DIFF,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<GitDiff, ClientError>, cx| {
                let Some(diff) = this
                    .diff
                    .as_mut()
                    .filter(|diff| diff.file == file && diff.staged == staged)
                else {
                    return;
                };
                diff.state = match result {
                    Ok(text) => DiffState::Ready(text),
                    Err(error) => DiffState::Failed(git_panel::error_text(&error)),
                };
                cx.notify();
            },
        );
    }

    fn say(&mut self, text: String, error: bool) {
        self.notice = Some(Notice { text, error });
    }

    /// Runs `method` on the background executor and hands the decoded reply to `done`.
    fn call<R: Send + 'static>(
        &self,
        method: &'static str,
        params: serde_json::Result<Value>,
        decode: fn(Value) -> serde_json::Result<R>,
        cx: &mut Context<'_, Self>,
        done: impl FnOnce(&mut Self, Result<R, ClientError>, &mut Context<'_, Self>) + 'static,
    ) {
        let client = Arc::clone(&self.client);
        let task = cx.background_executor().spawn(async move {
            let reply = client.call_json(method.to_owned(), params?, CALL_TIMEOUT)?;
            Ok(decode(reply)?)
        });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            drop(this.update(cx, |this, cx| done(this, result, cx)));
        })
        .detach();
    }

    /// Applies a burst of subscription messages; returns `false` once it ended.
    fn feed(&mut self, burst: Vec<Feed>, cx: &mut Context<'_, Self>) -> bool {
        let mut changed = false;
        let mut tickets = false;
        let mut wiki = None;
        for message in burst {
            match message {
                Feed::Opened(lines) => self.lines = Some(lines),
                Feed::Changed(root) => changed |= self.watched.as_deref() == Some(root.as_str()),
                Feed::Job(job) => self.job_finished(job, cx),
                Feed::Incomplete(root) => {
                    self.incomplete |= self.watched.as_deref() == Some(root.as_str());
                }
                Feed::Files {
                    root,
                    paths,
                    overflow,
                } => self.files_changed(&root, &paths, overflow, cx),
                Feed::Ticket => tickets |= self.tab == Tab::Tickets,
                Feed::Wiki(pages) => wiki = Some(wiki.unwrap_or(false) || pages),
                Feed::SearchHits(id, batch) => {
                    let _changed = self.search_hits(id, batch);
                }
                Feed::Missed => self.search_missed(cx),
                Feed::Ended(reason) => {
                    self.lines = None;
                    self.say(text::panel::watch_ended(reason), true);
                    cx.notify();
                    return false;
                }
            }
        }
        if changed {
            self.refresh(cx);
            if self.view == View::History {
                self.reload_history(cx);
            }
        }
        if tickets {
            self.load_tickets(cx);
        }
        if let Some(pages) = wiki {
            self.wiki_changed(pages, cx);
        }
        cx.notify();
        true
    }

    fn close(&mut self) {
        if let Some(lines) = self.lines.take() {
            lines.close();
        }
    }
}

impl Drop for Panel {
    fn drop(&mut self) {
        // Closing wakes the reader thread so it can end.
        self.close();
        if let Some(id) = self.search.as_mut().and_then(search::SearchTab::stop) {
            // The connection outlives the panel, so its search would run on unseen.
            let client = Arc::clone(&self.client);
            let cancelled = thread::Builder::new()
                .name("krill-desktop-search-cancel".into())
                .spawn(move || search::cancel(&client, id));
            drop(cancelled);
        }
        if self.files.root().is_some() {
            // The connection outlives the panel, so its Files watch is released here.
            let client = Arc::clone(&self.client);
            let released = thread::Builder::new()
                .name("krill-desktop-files-release".into())
                .spawn(move || {
                    let params = serde_json::json!({ "root": null, "expanded": [] });
                    drop(client.call_json(FS_WATCH.to_owned(), params, OPEN_TIMEOUT));
                });
            drop(released);
        }
    }
}

/// Reads the event subscription and forwards the Git events.
fn read(client: &Client, sender: &UnboundedSender<Feed>) {
    let lines = match EventLines::events(client, Some(OPEN_TIMEOUT)) {
        Ok(lines) => Arc::new(lines),
        Err(error) => {
            drop(sender.unbounded_send(Feed::Ended(git_panel::error_text(&error))));
            return;
        }
    };
    if sender
        .unbounded_send(Feed::Opened(Arc::clone(&lines)))
        .is_err()
    {
        lines.close();
        return;
    }
    loop {
        let message = match lines.next_line() {
            Ok(line) => match panel_feed(&line) {
                Some(message) => message,
                None => continue,
            },
            Err(error) => Feed::Ended(git_panel::error_text(&error)),
        };
        let ended = matches!(message, Feed::Ended(_));
        if sender.unbounded_send(message).is_err() {
            lines.close();
            return;
        }
        if ended {
            return;
        }
    }
}

/// Picks the Git, Files, and ticket events out of the subscription's lines.
fn panel_feed(line: &str) -> Option<Feed> {
    // Snapshots and terminal events are most lines; they are skipped without parsing.
    let wanted = line.contains("\"git_")
        || line.contains("\"fs_changed\"")
        || line.contains("\"type\":\"ticket\"")
        || line.contains("\"type\":\"search_hits\"")
        || line.contains("\"type\":\"missed\"")
        || line.contains("\"type\":\"wiki");
    if !wanted {
        return None;
    }
    match serde_json::from_str(line).ok()? {
        Event::GitChanged { root } => Some(Feed::Changed(root)),
        Event::GitJob { job, .. } => Some(Feed::Job(job)),
        Event::GitWatchIncomplete { root } => Some(Feed::Incomplete(root)),
        Event::FsChanged {
            root,
            paths,
            overflow,
        } => Some(Feed::Files {
            root,
            paths,
            overflow,
        }),
        Event::Ticket { .. } => Some(Feed::Ticket),
        Event::Wiki { kind, .. } => Some(Feed::Wiki(kind != "batch_ready")),
        Event::WikiSynced { .. } => Some(Feed::Wiki(true)),
        Event::Missed => Some(Feed::Missed),
        event @ Event::SearchHits { .. } => {
            search_panel::Batch::from_event(event).map(|(id, batch)| Feed::SearchHits(id, batch))
        }
        _ => None,
    }
}

/// Feeds subscription messages to the panel until it ends or the panel is gone.
async fn receive(
    panel: WeakEntity<Panel>,
    mut receiver: UnboundedReceiver<Feed>,
    cx: &mut AsyncApp,
) {
    while let Some(first) = receiver.next().await {
        let mut burst = vec![first];
        while let Ok(more) = receiver.try_recv() {
            burst.push(more);
        }
        let going = panel.update(cx, |panel, cx| panel.feed(burst, cx));
        if !matches!(going, Ok(true)) {
            break;
        }
    }
}

impl EventEmitter<PanelEvent> for Panel {}

/// Returns whether `next` shows the worktree of `shown` on another branch.
fn branch_moved(shown: &Load, next: &Result<GitStatus, ClientError>) -> bool {
    match (shown, next) {
        (Load::Ready(shown), Ok(next)) => shown.root == next.root && shown.branch != next.branch,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on(root: &str, branch: Option<&str>) -> GitStatus {
        GitStatus {
            root: root.to_owned(),
            branch: branch.map(str::to_owned),
            ahead: 0,
            behind: 0,
            entries: Vec::new(),
            truncated: false,
            operation: None,
            conflicts: Vec::new(),
        }
    }

    #[test]
    fn only_a_new_branch_of_the_same_worktree_counts_as_moved() {
        let shown = Load::Ready(on("/r", Some("main")));
        assert!(branch_moved(&shown, &Ok(on("/r", Some("topic")))));
        assert!(branch_moved(&shown, &Ok(on("/r", None))));
        assert!(!branch_moved(&shown, &Ok(on("/r", Some("main")))));
        assert!(!branch_moved(&shown, &Ok(on("/other", Some("topic")))));
        assert!(!branch_moved(&Load::Loading, &Ok(on("/r", Some("topic")))));
        let failed = Err(ClientError::Rpc(krill_protocol::rpc::RpcError {
            code: NOT_A_REPOSITORY,
            message: String::new(),
            data: None,
        }));
        assert!(!branch_moved(&shown, &failed));
    }

    #[test]
    fn only_panel_events_are_kept() {
        assert!(matches!(
            panel_feed(r#"{"type":"git_changed","root":"/r"}"#),
            Some(Feed::Changed(root)) if root == "/r"
        ));
        assert!(matches!(
            panel_feed(r#"{"type":"git_job","job":7,"root":"/r"}"#),
            Some(Feed::Job(7))
        ));
        assert!(matches!(
            panel_feed(r#"{"type":"git_watch_incomplete","root":"/r"}"#),
            Some(Feed::Incomplete(_))
        ));
    }

    #[test]
    fn files_and_ticket_events_are_kept() {
        assert!(matches!(
            panel_feed(r#"{"type":"fs_changed","root":"/r","paths":["/r/a"],"overflow":false}"#),
            Some(Feed::Files { paths, overflow: false, .. }) if paths == ["/r/a"]
        ));
        assert!(matches!(
            panel_feed(r#"{"type":"ticket","id":4}"#),
            Some(Feed::Ticket)
        ));
        assert!(panel_feed(r#"{"type":"inbox","id":4}"#).is_none());
        assert!(matches!(
            panel_feed(r#"{"type":"missed"}"#),
            Some(Feed::Missed)
        ));
        assert!(matches!(
            panel_feed(
                r#"{"type":"search_hits","id":3,"hits":[{"path":"/r/a","line":1,"character":0,"end_character":2,"preview":"ab"}],"done":false,"truncated":false}"#
            ),
            Some(Feed::SearchHits(3, _))
        ));
        assert!(panel_feed(r#"{"type":"layout","rev":3}"#).is_none());
        assert!(panel_feed("not json \"git_").is_none());
    }

    #[test]
    fn 위키_이벤트는_페이지가_바뀌었는지와_함께_남긴다() {
        assert!(matches!(
            panel_feed(r#"{"type":"wiki","kind":"applied","batch":7}"#),
            Some(Feed::Wiki(true))
        ));
        assert!(matches!(
            panel_feed(r#"{"type":"wiki","kind":"batch_ready","batch":8}"#),
            Some(Feed::Wiki(false))
        ));
        assert!(matches!(
            panel_feed(r#"{"type":"wiki.synced","refs":["refs/heads/main"]}"#),
            Some(Feed::Wiki(true))
        ));
    }
}
