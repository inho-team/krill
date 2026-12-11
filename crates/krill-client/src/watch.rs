//! Keeps a client's view of one machine's terminals and layout in sync.

mod state;

pub use state::{LineOutcome, Phase, TermBatch, TrackedTerm, WatchSnapshot, WatchState};
