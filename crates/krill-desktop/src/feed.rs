//! Reader thread that moves attached terminal output into a screen grid.

use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;

use futures::channel::mpsc::UnboundedSender;
use krill_client::attach::{Stream, TerminalEvent};

use crate::grid::TermGrid;

/// Whether the attachment still delivers output.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum FeedState {
    /// Output is still arriving.
    Live,
    /// The stream ended, with the reason shown to the user.
    Ended(String),
}

/// Shared state written by the reader thread and read by the view.
#[derive(Clone)]
pub struct Feed {
    /// Screen the output is parsed into.
    pub grid: Arc<Mutex<TermGrid>>,
    /// Whether the stream is still live.
    pub state: Arc<Mutex<FeedState>>,
    /// Set when history lines were dropped or the screen was reset, so line
    /// numbers held by a selection may no longer point at the same text.
    ///
    /// The view swaps it back to `false` when it reads it.
    pub trimmed: Arc<AtomicBool>,
}

/// What [`apply`] did to the grid.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Applied {
    /// The new state when the stream ended.
    pub ended: Option<FeedState>,
    /// Whether existing lines moved or vanished (history trimmed or screen reset).
    pub moved: bool,
}

/// Applies one stream event to `grid` and reports what changed.
pub fn apply(grid: &mut TermGrid, event: TerminalEvent) -> Applied {
    match event {
        TerminalEvent::Output(bytes) => Applied {
            ended: None,
            moved: grid.feed(&bytes).history_trimmed,
        },
        // The daemon dropped output this viewer had not read; its replay
        // follows, so start from a blank screen instead of drawing over it.
        TerminalEvent::Recovery { .. } => {
            grid.reset();
            Applied {
                ended: None,
                moved: true,
            }
        }
        TerminalEvent::Closed(reason) => Applied {
            ended: Some(FeedState::Ended(
                reason.unwrap_or_else(|| "detached".to_owned()),
            )),
            moved: false,
        },
    }
}

/// Starts the reader thread for `stream` and sends `()` on `notify` after each change.
///
/// The thread stops when the stream ends or `notify` is closed; in the latter
/// case it detaches the stream.
///
/// # Errors
/// Returns an error when the thread cannot be spawned.
pub fn start(
    stream: Arc<Stream>,
    grid: Arc<Mutex<TermGrid>>,
    notify: UnboundedSender<()>,
) -> io::Result<Feed> {
    let feed = Feed {
        grid,
        state: Arc::new(Mutex::new(FeedState::Live)),
        trimmed: Arc::new(AtomicBool::new(false)),
    };
    let shared = feed.clone();
    // The thread ends on its own when the stream closes or the view goes away.
    let _reader = thread::Builder::new()
        .name("krill-desktop-feed".into())
        .spawn(move || run(&stream, &shared, &notify))?;
    Ok(feed)
}

fn run(stream: &Stream, feed: &Feed, notify: &UnboundedSender<()>) {
    loop {
        let event = stream
            .read_uncredited()
            .unwrap_or_else(|error| TerminalEvent::Closed(Some(error.to_string())));
        let credit = match &event {
            TerminalEvent::Output(bytes) => bytes.len(),
            _ => 0,
        };
        let applied = apply(
            &mut feed.grid.lock().unwrap_or_else(PoisonError::into_inner),
            event,
        );
        if applied.moved {
            feed.trimmed.store(true, Ordering::Release);
        }
        // Credit returns only after parsing so the daemon never runs ahead of the screen.
        if credit > 0 {
            stream.consume_output(credit);
        }
        if let Some(state) = applied.ended {
            *feed.state.lock().unwrap_or_else(PoisonError::into_inner) = state;
            drop(notify.unbounded_send(()));
            return;
        }
        if notify.unbounded_send(()).is_err() {
            drop(stream.detach());
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_is_parsed() {
        let mut grid = TermGrid::new(2, 10);
        let applied = apply(&mut grid, TerminalEvent::Output(b"hi".to_vec()));
        assert_eq!(applied.ended, None);
        assert!(!applied.moved);
        assert!(grid.lines()[0][0].text.starts_with("hi"));
    }

    #[test]
    fn recovery_resets_grid() {
        let mut grid = TermGrid::new(2, 10);
        let _effect = grid.feed(b"stale");
        let event = TerminalEvent::Recovery {
            replay_bytes: 0,
            live_start: 0,
        };
        assert_eq!(
            apply(&mut grid, event),
            Applied {
                ended: None,
                moved: true
            }
        );
        assert!(
            grid.lines()
                .iter()
                .flatten()
                .all(|run| run.text.trim().is_empty())
        );
    }

    #[test]
    fn trimmed_history_reports_moved_lines() {
        let mut grid = TermGrid::new(2, 10);
        let fill = "x\n".repeat(crate::grid::SCROLLBACK_LINES + 10);
        let _first = apply(&mut grid, TerminalEvent::Output(fill.into_bytes()));
        let applied = apply(&mut grid, TerminalEvent::Output(b"more\nlines\n".to_vec()));
        assert!(applied.moved);
    }

    #[test]
    fn closed_stream_marks_view_ended() {
        let mut grid = TermGrid::new(2, 10);
        assert_eq!(
            apply(&mut grid, TerminalEvent::Closed(Some("eof".into()))).ended,
            Some(FeedState::Ended("eof".into()))
        );
        assert_eq!(
            apply(&mut grid, TerminalEvent::Closed(None)).ended,
            Some(FeedState::Ended("detached".into()))
        );
    }
}
