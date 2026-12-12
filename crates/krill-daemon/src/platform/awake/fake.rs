use std::cell::Cell;
use std::io;

thread_local! {
    pub(crate) static FAIL_START: Cell<bool> = const { Cell::new(false) };
    pub(crate) static ALIVE: Cell<bool> = const { Cell::new(true) };
}

pub(super) struct Inner;

impl Inner {
    pub(super) fn hold() -> io::Result<Self> {
        if FAIL_START.get() {
            return Err(io::Error::other("fake awake start failed"));
        }
        ALIVE.set(true);
        Ok(Self)
    }

    #[expect(clippy::unused_self, reason = "matches the platform method signature")]
    pub(super) fn is_alive(&mut self) -> bool {
        ALIVE.get()
    }
}
