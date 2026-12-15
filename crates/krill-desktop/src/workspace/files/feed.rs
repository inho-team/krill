//! The document event subscription shared by every open file view.
//!
//! Like the right panel and the meter, it opens its own event subscription on the
//! workspace's connection, on a reader thread that keeps only `doc` and `missed`
//! lines. It exists only while a file tab is open, so a workspace without files
//! pays nothing for it.

use std::sync::Arc;
use std::thread;
use std::time::Duration;

use futures::StreamExt;
use futures::channel::mpsc::{UnboundedReceiver, UnboundedSender, unbounded};
use gpui::{AsyncWindowContext, Context, WeakEntity, Window};
use krill_client::Client;
use krill_client::events::EventLines;
use krill_protocol::api::Event;

use super::super::Workspace;
use crate::file_view::DocEvent;

/// How long opening the event subscription may take.
const OPEN_TIMEOUT: Duration = Duration::from_secs(10);

/// A message from the subscription thread.
enum Feed {
    Opened(Arc<EventLines>),
    Doc(String, DocEvent),
    /// The daemon dropped events for this subscriber; documents must be read again.
    Missed,
    Ended,
}

/// Where the subscription stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Stage {
    Opening,
    Open,
    /// It could not open; views work without events until the next connection.
    Failed,
}

/// The subscription of one connection generation.
pub(super) struct DocFeed {
    generation: u64,
    lines: Option<Arc<EventLines>>,
    stage: Stage,
}

impl Drop for DocFeed {
    fn drop(&mut self) {
        // Closing wakes the reader thread so it can end.
        if let Some(lines) = self.lines.take() {
            lines.close();
        }
    }
}

impl Workspace {
    /// Whether file views may be made: the subscription of this connection is open or failed.
    ///
    /// Starts the subscription when there is none for this connection.
    pub(super) fn feed_ready(&mut self, window: &Window, cx: &mut Context<'_, Self>) -> bool {
        let generation = self.generation;
        match &self.files.feed {
            Some(feed) if feed.generation == generation => feed.stage != Stage::Opening,
            _ => {
                self.start_feed(window, cx);
                false
            }
        }
    }

    fn start_feed(&mut self, window: &Window, cx: &mut Context<'_, Self>) {
        let Some(client) = self.client() else {
            return;
        };
        let generation = self.generation;
        let (sender, receiver) = unbounded();
        let spawned = thread::Builder::new()
            .name("krill-desktop-docs".into())
            .spawn(move || read(&client, &sender));
        let stage = if spawned.is_ok() {
            cx.spawn_in(window, async move |this, cx| {
                receive(this, receiver, generation, cx).await;
            })
            .detach();
            Stage::Opening
        } else {
            Stage::Failed
        };
        self.files.feed = Some(DocFeed {
            generation,
            lines: None,
            stage,
        });
    }

    /// Gives up on a subscription that never opened; one that ended after opening is opened again.
    fn end_feed(&mut self) {
        let Some(feed) = self.files.feed.as_mut() else {
            return;
        };
        if feed.stage == Stage::Opening {
            feed.stage = Stage::Failed;
        } else {
            self.files.feed = None;
        }
    }

    /// Takes a burst of subscription messages; returns whether to keep listening.
    fn doc_feed(
        &mut self,
        burst: Vec<Feed>,
        generation: u64,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> bool {
        let mut restart = false;
        let mut ended = false;
        for message in burst {
            let Some(feed) = self
                .files
                .feed
                .as_mut()
                .filter(|feed| feed.generation == generation)
            else {
                return false;
            };
            match message {
                Feed::Opened(lines) => {
                    feed.lines = Some(lines);
                    feed.stage = Stage::Open;
                    // Views kept from an earlier subscription may have missed events.
                    self.resync_files(cx);
                    restart = true;
                }
                Feed::Doc(path, event) => self.route_doc_event(&path, event, cx),
                Feed::Missed => self.resync_files(cx),
                Feed::Ended => ended = true,
            }
        }
        if ended {
            self.end_feed();
            restart = true;
        }
        if restart {
            self.sync_files(window, cx);
            cx.notify();
        }
        true
    }
}

/// Reads the event subscription and forwards the document events.
fn read(client: &Client, sender: &UnboundedSender<Feed>) {
    let Ok(lines) = EventLines::events(client, Some(OPEN_TIMEOUT)) else {
        drop(sender.unbounded_send(Feed::Ended));
        return;
    };
    let lines = Arc::new(lines);
    if sender
        .unbounded_send(Feed::Opened(Arc::clone(&lines)))
        .is_err()
    {
        lines.close();
        return;
    }
    loop {
        let message = match lines.next_line() {
            Ok(line) => match doc_feed(&line) {
                Some(message) => message,
                None => continue,
            },
            Err(_) => Feed::Ended,
        };
        let ended = matches!(message, Feed::Ended);
        if sender.unbounded_send(message).is_err() {
            lines.close();
            return;
        }
        if ended {
            return;
        }
    }
}

/// Picks the document and missed events out of the subscription's lines.
fn doc_feed(line: &str) -> Option<Feed> {
    // Snapshots and terminal events are most lines; they are skipped without parsing.
    if !line.contains("\"type\":\"doc\"") && !line.contains("\"type\":\"missed\"") {
        return None;
    }
    match serde_json::from_str(line).ok()? {
        Event::Missed => Some(Feed::Missed),
        event => DocEvent::from_event(event).map(|(path, event)| Feed::Doc(path, event)),
    }
}

/// Feeds subscription messages to the workspace until it ends or the workspace is gone.
async fn receive(
    workspace: WeakEntity<Workspace>,
    mut receiver: UnboundedReceiver<Feed>,
    generation: u64,
    cx: &mut AsyncWindowContext,
) {
    while let Some(first) = receiver.next().await {
        let mut burst = vec![first];
        while let Ok(more) = receiver.try_recv() {
            burst.push(more);
        }
        let going = workspace.update_in(cx, |workspace, window, cx| {
            workspace.doc_feed(burst, generation, window, cx)
        });
        if !matches!(going, Ok(true)) {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 문서와_놓침_이벤트만_고른다() {
        assert!(doc_feed(r#"{"type":"snapshot","terms":[]}"#).is_none());
        assert!(matches!(
            doc_feed(r#"{"type":"missed"}"#),
            Some(Feed::Missed)
        ));
        let line = r#"{"type":"doc","path":"/r/a.rs","kind":"lease","version":3,"changes":null,"holder":null,"disk_hash":"h","new_path":null}"#;
        let Some(Feed::Doc(path, event)) = doc_feed(line) else {
            panic!("a doc event");
        };
        assert_eq!(path, "/r/a.rs");
        assert_eq!(event.version, 3);
    }
}
