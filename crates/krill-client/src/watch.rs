//! Keeps a client's view of one machine's terminals and layout in sync.

mod driver;
mod state;

pub use driver::{Connector, Listener, Watch, WatchOptions, WatchUpdate};

pub use state::{
    LineOutcome, Phase, RetryPolicy, TermBatch, TrackedTerm, WatchSnapshot, WatchState,
};
