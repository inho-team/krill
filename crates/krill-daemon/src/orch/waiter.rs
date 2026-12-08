use std::io;
use std::sync::{Arc, PoisonError};
use std::time::{Duration, Instant};

use crate::runtime::TermId;

use super::Inner;

/// A registered check caller that suppresses pointer writes until dropped.
pub struct Waiter<'a> {
    inner: &'a Arc<Inner>,
    terminal: TermId,
}

impl Inner {
    pub(super) fn register_waiter(self: &Arc<Self>, terminal: TermId) -> Waiter<'_> {
        *self.lock().waiters.entry(terminal).or_default() += 1;
        Waiter {
            inner: self,
            terminal,
        }
    }
}

impl Waiter<'_> {
    /// Waits for unread mail without consuming it.
    ///
    /// Returns false on timeout or shutdown. Callers can wait in increments
    /// on the same lease while writing keepalive output.
    ///
    /// # Errors
    /// Returns an error if the mailbox could not be read.
    pub fn wait(&self, timeout: Duration) -> io::Result<bool> {
        self.wait_for(timeout, || {
            Ok(self.inner.mailbox.state(self.terminal)?.unread > 0)
        })
    }

    /// Waits until the caller's mailbox predicate is satisfied.
    ///
    /// # Errors
    ///
    /// Returns an error from the predicate.
    pub fn wait_for(
        &self,
        timeout: Duration,
        mut ready: impl FnMut() -> io::Result<bool>,
    ) -> io::Result<bool> {
        let started = Instant::now();
        let mut state = self.inner.lock();
        loop {
            if state.stopping {
                return Ok(false);
            }
            if ready()? {
                return Ok(true);
            }
            let remaining = timeout.saturating_sub(started.elapsed());
            if remaining.is_zero() {
                return Ok(false);
            }
            let (next, _) = self
                .inner
                .available
                .wait_timeout(state, remaining)
                .unwrap_or_else(PoisonError::into_inner);
            state = next;
        }
    }
}

impl Drop for Waiter<'_> {
    fn drop(&mut self) {
        let mut state = self.inner.lock();
        let Some(count) = state.waiters.get_mut(&self.terminal) else {
            return;
        };
        *count -= 1;
        if *count == 0 {
            let _count = state.waiters.remove(&self.terminal);
            drop(state);
            if let Err(error) = self.inner.notify(self.terminal) {
                Inner::report(self.terminal, &error);
            }
        }
    }
}
