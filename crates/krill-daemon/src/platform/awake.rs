//! Idle system sleep prevention held only while it is needed.

use std::io;

/// Whether this platform can prevent idle system sleep.
pub(crate) const SUPPORTED: bool = cfg!(any(test, target_os = "macos", windows));

/// Prevents idle system sleep until dropped.
pub(crate) struct Awake {
    inner: imp::Inner,
}

impl Awake {
    /// Starts preventing idle system sleep. Display sleep and lid-close sleep are unaffected.
    ///
    /// # Errors
    ///
    /// Returns an error if the platform is unsupported or the OS refuses the request.
    pub(crate) fn hold() -> io::Result<Self> {
        imp::Inner::hold().map(|inner| Self { inner })
    }

    /// Reports whether the prevention is still in effect.
    pub(crate) fn is_alive(&mut self) -> bool {
        self.inner.is_alive()
    }
}

#[cfg(test)]
pub(crate) mod fake;
#[cfg(test)]
use fake as imp;

#[cfg(all(not(test), target_os = "macos"))]
mod imp {
    use std::io;
    use std::process::{Child, Command, Stdio};

    pub(super) struct Inner(Child);

    impl Inner {
        pub(super) fn hold() -> io::Result<Self> {
            // `-w` ends the assertion with this daemon, so no generation outlives it.
            Command::new("/usr/bin/caffeinate")
                .args(["-i", "-s", "-w", &std::process::id().to_string()])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map(Self)
        }

        pub(super) fn is_alive(&mut self) -> bool {
            matches!(self.0.try_wait(), Ok(None))
        }
    }

    impl Drop for Inner {
        fn drop(&mut self) {
            drop(self.0.kill());
            drop(self.0.wait());
        }
    }
}

#[cfg(all(not(test), windows))]
#[expect(unsafe_code, reason = "SetThreadExecutionState is a Win32 FFI call")]
mod imp {
    use std::io;
    use std::sync::mpsc::{self, Receiver, Sender};
    use std::thread::{self, JoinHandle};

    use windows_sys::Win32::System::Power::{
        ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetThreadExecutionState,
    };

    pub(super) struct Inner {
        stop: Option<Sender<()>>,
        thread: Option<JoinHandle<()>>,
    }

    impl Inner {
        pub(super) fn hold() -> io::Result<Self> {
            let (stop, stopped) = mpsc::channel::<()>();
            let (ready, started) = mpsc::channel();
            // The execution state belongs to the calling thread, so one thread holds it.
            let thread = thread::Builder::new()
                .name("core-awake".into())
                .spawn(move || hold_until_stopped(&ready, &stopped))?;
            if started.recv().unwrap_or(false) {
                Ok(Self {
                    stop: Some(stop),
                    thread: Some(thread),
                })
            } else {
                drop(thread.join());
                Err(io::Error::other("SetThreadExecutionState failed"))
            }
        }

        pub(super) fn is_alive(&mut self) -> bool {
            self.thread
                .as_ref()
                .is_some_and(|thread| !thread.is_finished())
        }
    }

    fn hold_until_stopped(ready: &Sender<bool>, stopped: &Receiver<()>) {
        // SAFETY: SetThreadExecutionState only reads its flag argument.
        let previous = unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
        let held = previous != 0;
        if ready.send(held).is_err() || !held {
            return;
        }
        // Nothing is ever sent; dropping the sender is the stop signal.
        while stopped.recv().is_ok() {}
        // SAFETY: as above; clears this thread's requirement.
        let _cleared = unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
    }

    impl Drop for Inner {
        fn drop(&mut self) {
            drop(self.stop.take());
            if let Some(thread) = self.thread.take() {
                drop(thread.join());
            }
        }
    }
}

#[cfg(not(any(test, target_os = "macos", windows)))]
mod imp {
    use std::io;

    pub(super) struct Inner;

    impl Inner {
        pub(super) fn hold() -> io::Result<Self> {
            Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "sleep prevention is unsupported on this platform",
            ))
        }

        #[expect(clippy::unused_self, reason = "matches the macOS method signature")]
        pub(super) fn is_alive(&mut self) -> bool {
            false
        }
    }
}
