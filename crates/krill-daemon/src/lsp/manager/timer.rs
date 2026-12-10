use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, Weak};
use std::thread;
use std::time::Instant;

use crate::runtime::diagnostic;

use super::Manager;

#[derive(Default)]
pub(super) struct Timer {
    state: Mutex<State>,
    wake: Condvar,
}

#[derive(Default)]
struct State {
    running: bool,
    generation: u64,
}

impl Timer {
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn start(self: &Arc<Self>, manager: &Weak<Manager>) {
        let mut state = self.state();
        state.generation = state.generation.wrapping_add(1);
        self.wake.notify_one();
        if state.running {
            return;
        }
        let timer = self.clone();
        let manager = manager.clone();
        match thread::Builder::new()
            .name("lsp-timer".into())
            .spawn(move || timer.run(&manager))
        {
            Ok(_thread) => state.running = true,
            Err(err) => diagnostic(format_args!("cannot start language server timer: {err}")),
        }
    }

    pub(super) fn notify(&self) {
        let mut state = self.state();
        state.generation = state.generation.wrapping_add(1);
        self.wake.notify_one();
    }

    fn run(&self, manager: &Weak<Manager>) {
        loop {
            let generation = self.state().generation;
            let Some(manager) = manager.upgrade() else {
                self.state().running = false;
                return;
            };
            let next = manager.tick(Instant::now());
            let active = manager.timer_needed();
            drop(manager);

            let mut state = self.state();
            if state.generation != generation {
                continue;
            }
            if !active {
                state.running = false;
                return;
            }
            if let Some(deadline) = next {
                let _state = self
                    .wake
                    .wait_timeout_while(
                        state,
                        deadline.saturating_duration_since(Instant::now()),
                        |state| state.generation == generation,
                    )
                    .unwrap_or_else(PoisonError::into_inner);
            } else {
                let _state = self
                    .wake
                    .wait_while(state, |state| state.generation == generation)
                    .unwrap_or_else(PoisonError::into_inner);
            }
        }
    }

    #[cfg(test)]
    pub(super) fn running(&self) -> bool {
        self.state().running
    }
}
