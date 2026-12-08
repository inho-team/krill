use std::io;
use std::time::Duration;

use super::WakeReader;

impl WakeReader {
    #[expect(clippy::unused_self, reason = "matches the Unix method signature")]
    pub(crate) fn wait_timeout(&self, _duration: Duration) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
}
