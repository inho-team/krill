use std::io;
use std::time::Duration;

use rustix::event::{PollFd, PollFlags, Timespec};

use super::{WakeReader, poll_ready};

impl WakeReader {
    pub(crate) fn wait_timeout(&self, duration: Duration) -> io::Result<()> {
        let timeout = Timespec {
            tv_sec: i64::try_from(duration.as_secs()).unwrap_or(i64::MAX),
            tv_nsec: duration.subsec_nanos().into(),
        };
        poll_ready(
            &mut [PollFd::new(&self.stream, PollFlags::IN)],
            Some(&timeout),
        )
    }
}
