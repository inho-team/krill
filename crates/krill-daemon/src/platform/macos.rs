//! macOS process memory counters.
#![expect(unsafe_code, reason = "libproc has no safe process usage wrapper")]

use std::io;
use std::mem::MaybeUninit;

use crate::memory::{MemError, MemSample};

pub(super) mod computer;

pub(super) fn sample(pid: u32) -> Result<MemSample, MemError> {
    let pid =
        i32::try_from(pid).map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error))?;
    let mut info = MaybeUninit::<libc::rusage_info_v0>::uninit();
    // SAFETY: The buffer is aligned writable storage for the selected V0 layout.
    // libproc initializes that layout on success, and we read it only after a zero return.
    let info = unsafe {
        if libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V0, info.as_mut_ptr().cast()) != 0 {
            return Err(io::Error::last_os_error().into());
        }
        info.assume_init()
    };
    Ok(MemSample {
        rss_kib: info.ri_resident_size / 1024,
        footprint_kib: Some(info.ri_phys_footprint / 1024),
        pss_kib: None,
    })
}
