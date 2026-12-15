//! The Inbox tab among the file tabs of a space, and the open-item count on
//! the Inbox button.
//!
//! The tab id is [`inbox::TAB_ID`]; one view serves every space on a
//! connection, made when the tab is first shown and dropped with the last
//! Inbox tab or the connection. The count is read when a connection goes live
//! and again only on Inbox events, which the watch subscription already
//! carries ([`crate::machine::Machine::take_signals`]); nothing polls.

use std::sync::Arc;
use std::time::Duration;

use futures::StreamExt;
use futures::channel::mpsc::UnboundedReceiver;
use gpui::{AppContext, AsyncWindowContext, Context, Entity, WeakEntity, Window};
use krill_client::watch::Phase;
use krill_protocol::bots::INBOX_LIST;

use super::super::Workspace;
use crate::inbox::{self, Signal};
use crate::inbox_view::InboxView;
use crate::tab_row::{TabItem, TabKind};
use crate::text;

/// How long counting the open items may take.
const COUNT_TIMEOUT: Duration = Duration::from_secs(10);

/// Whether a count runs, and whether another is wanted after it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum Counting {
    #[default]
    Idle,
    Running,
    Again,
}

/// The Inbox view and count of the shown machine.
#[derive(Default)]
pub(in crate::workspace) struct InboxState {
    /// The view, with the connection generation it reads on.
    view: Option<(u64, Entity<InboxView>)>,
    /// A wiki batch to show once the view exists.
    batch: Option<i64>,
    /// Open items, once counted.
    pub(in crate::workspace) count: Option<usize>,
    /// The connection the count was read on.
    counted: Option<u64>,
    counting: Counting,
    /// The Inbox is shown in the middle while no space is selected.
    loose: bool,
}

impl InboxState {
    /// Drops the view, after its last tab closed.
    pub(super) fn close(&mut self) {
        self.view = None;
        self.batch = None;
        self.loose = false;
    }
}

impl Workspace {
    /// Opens the Inbox tab in the selected space, showing wiki batch `batch` when given.
    ///
    /// With no space selected, the Inbox fills the middle without a tab, so a user with
    /// bots but no space can still answer it.
    pub(in crate::workspace) fn open_inbox(
        &mut self,
        batch: Option<i64>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.files.inbox.batch = batch;
        let Some(space) = self.view.space.clone() else {
            self.files.inbox.loose = true;
            self.sync_inbox(cx);
            cx.notify();
            return;
        };
        let _added = self.files.tabs.open(&space, inbox::TAB_ID);
        self.show_selection(window, cx);
        self.deliver_batch(cx);
    }

    /// Whether the Inbox fills the middle because no space is selected.
    pub(super) fn loose_inbox(&self) -> bool {
        self.files.inbox.loose && self.view.space.is_none()
    }

    /// Stops showing the Inbox without a tab once a space is selected, dropping its view
    /// unless an Inbox tab still uses it.
    pub(super) fn settle_loose_inbox(&mut self) {
        if !self.files.inbox.loose || self.view.space.is_none() {
            return;
        }
        self.files.inbox.loose = false;
        if !self.files.tabs.any(inbox::is_tab) {
            self.files.inbox.close();
        }
    }

    /// Opens the Inbox tab in the selected space, from the Inbox button.
    pub fn show_inbox(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.open_inbox(None, window, cx);
    }

    /// Makes the Inbox view on the live connection when its tab is shown.
    pub(super) fn sync_inbox(&mut self, cx: &mut Context<'_, Self>) {
        let generation = self.generation;
        let current = self
            .files
            .inbox
            .view
            .as_ref()
            .is_some_and(|(made, _)| *made == generation);
        if !current {
            if self.phase != Phase::Live {
                return;
            }
            let Some(client) = self.client() else {
                return;
            };
            let view = cx.new(|cx| InboxView::new(Arc::clone(&client), cx));
            self.files.inbox.view = Some((generation, view));
        }
        self.deliver_batch(cx);
    }

    /// Hands a waiting batch to the view once it exists.
    fn deliver_batch(&mut self, cx: &mut Context<'_, Self>) {
        let Some(view) = self.inbox_view() else {
            return;
        };
        if let Some(batch) = self.files.inbox.batch.take() {
            view.update(cx, |view, cx| view.focus_batch(batch, cx));
        }
    }

    /// Drops an Inbox view made on an earlier connection; it is made again when shown.
    pub(super) fn drop_stale_inbox(&mut self) {
        let generation = self.generation;
        if self
            .files
            .inbox
            .view
            .as_ref()
            .is_some_and(|(made, _)| *made != generation)
        {
            self.files.inbox.view = None;
        }
    }

    /// The Inbox view on the live connection, if made.
    pub(super) fn inbox_view(&self) -> Option<Entity<InboxView>> {
        self.files
            .inbox
            .view
            .as_ref()
            .filter(|(generation, _)| *generation == self.generation)
            .map(|(_, view)| view.clone())
    }

    /// The tab row item of the Inbox, with the open count once known.
    pub(super) fn inbox_tab_item(&self, selected: bool) -> TabItem {
        let title = match self.files.inbox.count {
            Some(count) if count > 0 => format!("{} · {count}", text::inbox::TITLE.get()),
            _ => text::inbox::TITLE.get().to_owned(),
        };
        TabItem {
            id: inbox::TAB_ID.to_owned(),
            title,
            dot: None,
            kind: TabKind::Inbox,
            selected,
        }
    }

    /// Open Inbox items on the shown machine, once counted on the live connection.
    pub(in crate::workspace) fn inbox_count(&self) -> Option<usize> {
        self.files
            .inbox
            .count
            .filter(|_| self.files.inbox.counted == Some(self.generation))
    }

    /// Counts the open items when a connection is live and not counted yet.
    pub(in crate::workspace) fn sync_inbox_count(&mut self, cx: &mut Context<'_, Self>) {
        if self.phase == Phase::Live && self.files.inbox.counted != Some(self.generation) {
            self.recount_inbox(cx);
        }
    }

    /// Reads the open items again; a count already running is followed by one more.
    fn recount_inbox(&mut self, cx: &mut Context<'_, Self>) {
        let state = &mut self.files.inbox;
        if state.counting != Counting::Idle {
            state.counting = Counting::Again;
            return;
        }
        let Some(client) = (self.phase == Phase::Live).then(|| self.client()).flatten() else {
            return;
        };
        self.files.inbox.counting = Counting::Running;
        let generation = self.generation;
        let task = cx.background_executor().spawn(async move {
            let params = serde_json::to_value(inbox::list_params(false))?;
            let reply = client.call_json(INBOX_LIST.to_owned(), params, COUNT_TIMEOUT)?;
            Ok::<_, krill_client::ClientError>(inbox::open_count(&reply))
        });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            drop(this.update(cx, |this, cx| this.counted(generation, result.ok(), cx)));
        })
        .detach();
    }

    fn counted(&mut self, generation: u64, count: Option<usize>, cx: &mut Context<'_, Self>) {
        let again = self.files.inbox.counting == Counting::Again;
        self.files.inbox.counting = Counting::Idle;
        if generation == self.generation
            && let Some(count) = count
        {
            self.files.inbox.count = Some(count);
            self.files.inbox.counted = Some(generation);
            cx.notify();
        }
        if again {
            self.recount_inbox(cx);
        }
    }

    /// Reacts to Inbox events: counts again and hands them to the view.
    fn inbox_signals(&mut self, signals: &[Signal], cx: &mut Context<'_, Self>) {
        if signals
            .iter()
            .any(|signal| matches!(signal, Signal::Item(_) | Signal::Missed))
        {
            self.recount_inbox(cx);
        }
        if let Some(view) = self.inbox_view() {
            view.update(cx, |view, cx| view.signal(signals, cx));
        }
    }
}

/// Feeds Inbox events to the workspace on the UI thread.
///
/// The loop ends when the machine's watch drops its sender.
pub(in crate::workspace) fn listen_inbox(
    signals: UnboundedReceiver<Signal>,
    epoch: u64,
    window: &Window,
    cx: &mut Context<'_, Workspace>,
) {
    cx.spawn_in(window, async move |this, cx| {
        receive(this, signals, epoch, cx).await;
    })
    .detach();
}

async fn receive(
    workspace: WeakEntity<Workspace>,
    mut signals: UnboundedReceiver<Signal>,
    epoch: u64,
    cx: &mut AsyncWindowContext,
) {
    while let Some(first) = signals.next().await {
        let mut burst = vec![first];
        while let Ok(more) = signals.try_recv() {
            burst.push(more);
        }
        // Events still queued from a machine the user switched away from are dropped.
        let going = workspace.update(cx, |workspace, cx| {
            let current = workspace.fleet.epoch == epoch;
            if current {
                workspace.inbox_signals(&burst, cx);
            }
            current
        });
        if !matches!(going, Ok(true)) {
            break;
        }
    }
}
