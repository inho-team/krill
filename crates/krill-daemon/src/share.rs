//! Daemon-side shared wiki service.

pub(crate) mod curator;
pub(crate) mod curator_flow;
pub(crate) mod dial;
pub(crate) mod edits;
pub(crate) mod host_ref;
pub(crate) mod ingest;
pub(crate) mod migrate;
pub(crate) mod outbox;
pub(crate) mod refresh;
pub(crate) mod session;
pub(crate) mod triggers;

/// Holds the synchronization state when a session enables sharing.
pub(crate) struct ShareService;
