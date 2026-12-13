//! One daemon connection kept live by a [`Watch`], delivered to the UI as snapshots.

use std::sync::Arc;
use std::time::Duration;

use futures::channel::mpsc::{self, UnboundedReceiver};
use krill_client::Client;
use krill_client::watch::{
    Connector, RetryPolicy, Watch, WatchOptions, WatchSnapshot, WatchUpdate,
};
use krill_protocol::layout::Layout;

use crate::daemon::DesktopError;

/// Delay between attempts to reach a daemon that is down.
const RETRY: Duration = Duration::from_secs(1);
/// Deadline for each call the watch makes.
const RPC_TIMEOUT: Duration = Duration::from_secs(10);

/// A watched daemon: its live connection plus a stream of state snapshots.
pub struct Machine {
    watch: Watch,
    updates: Option<UnboundedReceiver<WatchSnapshot>>,
}

impl Machine {
    /// Starts watching the daemon reached through `connect`, retrying every second.
    ///
    /// # Errors
    /// Returns [`DesktopError::Connect`] if the watch thread cannot start.
    pub fn start(connect: Connector) -> Result<Self, DesktopError> {
        let (sender, updates) = mpsc::unbounded();
        // The listener runs on the watch thread; calling back into the watch
        // from here would deadlock, so it only forwards state snapshots.
        let listener = Box::new(move |update| {
            if let WatchUpdate::State(snapshot) = update {
                // A closed channel only means the UI stopped listening.
                drop(sender.unbounded_send(snapshot));
            }
        });
        let options = WatchOptions {
            retry: RetryPolicy::Fixed(RETRY),
            rpc_timeout: RPC_TIMEOUT,
        };
        let watch = Watch::start(connect, listener, options)
            .map_err(|error| DesktopError::Connect(error.to_string()))?;
        Ok(Self {
            watch,
            updates: Some(updates),
        })
    }

    /// Hands over the snapshot stream; returns `None` once it was taken.
    pub fn take_updates(&mut self) -> Option<UnboundedReceiver<WatchSnapshot>> {
        self.updates.take()
    }

    /// Returns the connection while the watch is live.
    #[must_use]
    pub fn client(&self) -> Option<Arc<Client>> {
        self.watch.client()
    }

    /// Retries the connection now instead of waiting for the next attempt.
    pub fn reconnect(&self) {
        self.watch.reconnect();
    }

    /// Offers a layout this client saved so the snapshot catches up before the event arrives.
    pub fn accept_layout(&self, layout: &Layout) {
        if let Ok(json) = serde_json::to_string(layout) {
            self.watch.accept_layout(json);
        }
    }
}

/// Parses the snapshot's layout, or returns `None` when it is missing or malformed.
#[must_use]
pub fn parse_layout(snapshot: &WatchSnapshot) -> Option<Layout> {
    serde_json::from_str(snapshot.layout_json.as_deref()?).ok()
}
