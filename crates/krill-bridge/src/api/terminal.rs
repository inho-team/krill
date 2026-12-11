//! Terminal attachment and byte streams exported to Flutter.

use std::sync::Arc;
use std::thread;

use anyhow::Result;
use flutter_rust_bridge::frb;
use krill_client::attach::{Stream, TerminalEvent};
use krill_protocol::api::ViewerRole;

use crate::api::session::Session;
use crate::frb_generated::StreamSink;

/// Replay metadata needed to render and resume a terminal attachment.
pub struct AttachInfo {
    /// Number of replay payload bytes delivered before live data.
    pub replay_bytes: u64,
    /// Absolute source position of the first byte of live data.
    pub live_start: u64,
    /// Whether the daemon omitted an older part of the requested replay.
    pub lost: bool,
}

/// A parsed-output unit and an optional replacement point for the terminal UI.
pub struct OutputBatch {
    /// Terminal bytes to parse before returning their credit.
    pub bytes: Vec<u8>,
    /// Reset the terminal before the following replay batches.
    pub recovery: Option<AttachInfo>,
}

/// A viewer attached to one daemon terminal.
#[frb(opaque)]
pub struct Terminal {
    stream: Arc<Stream>,
}

impl Session {
    /// Attaches a phone viewer and lets the daemon fit the terminal to its grid.
    ///
    /// # Errors
    /// Returns an error if the terminal is unavailable or the attach request fails.
    pub fn attach_phone(
        &self,
        id: u32,
        cols: u16,
        rows: u16,
        resume: Option<u64>,
    ) -> Result<Terminal> {
        self.attach_as(id, cols, rows, resume, ViewerRole::Phone)
    }
}

impl Terminal {
    pub(super) fn new(stream: Stream) -> Self {
        Self {
            stream: Arc::new(stream),
        }
    }

    /// Returns the replay metadata from the attach response.
    pub fn info(&self) -> AttachInfo {
        let info = self.stream.attachment();
        AttachInfo {
            replay_bytes: info.replay_bytes,
            live_start: info.live_start,
            lost: info.lost,
        }
    }

    /// Starts delivering replay and live bytes to the supplied sink.
    ///
    /// # Errors
    /// Returns an error if the output reader cannot start.
    pub fn output(&self, sink: StreamSink<OutputBatch>) -> Result<()> {
        let stream = Arc::clone(&self.stream);
        let _reader = thread::Builder::new()
            .name("krill-bridge-terminal".into())
            .spawn(move || relay_output(&stream, &sink))?;
        Ok(())
    }

    /// Returns credit once Flutter has parsed the batch.
    #[frb(sync)]
    pub fn consume_output(&self, bytes: u32) {
        self.stream.consume_output(bytes as usize);
    }

    /// Sends input bytes to the terminal.
    ///
    /// # Errors
    /// Returns an error if the input cannot be confirmed or exceeds the wire limit.
    #[expect(
        clippy::needless_pass_by_value,
        reason = "FRB deserializes terminal input into an owned byte vector"
    )]
    pub fn write(&self, bytes: Vec<u8>) -> Result<()> {
        Ok(self.stream.write_input(&bytes)?)
    }

    /// Requests a new terminal size for this desktop viewer.
    ///
    /// # Errors
    /// Returns an error if the stream is closed or the connection fails.
    #[frb(sync)]
    pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        Ok(self.stream.resize(cols, rows)?)
    }

    /// Closes the attachment and leaves the terminal running.
    pub fn detach(&self) {
        drop(self.stream.detach());
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        self.detach();
    }
}

fn relay_output(stream: &Stream, sink: &StreamSink<OutputBatch>) {
    loop {
        let batch = match stream.read_uncredited() {
            Ok(TerminalEvent::Output(bytes)) => OutputBatch {
                bytes,
                recovery: None,
            },
            Ok(TerminalEvent::Recovery {
                replay_bytes,
                live_start,
            }) => OutputBatch {
                bytes: Vec::new(),
                recovery: Some(AttachInfo {
                    replay_bytes,
                    live_start,
                    lost: true,
                }),
            },
            Ok(TerminalEvent::Closed(reason)) => {
                drop(sink.add_error(format!(
                    "closed:{}",
                    reason.as_deref().unwrap_or("detached")
                )));
                break;
            }
            Err(error) => {
                drop(sink.add_error(format!("closed:{error}")));
                break;
            }
        };
        if sink.add(batch).is_err() {
            drop(stream.detach());
            break;
        }
    }
}
