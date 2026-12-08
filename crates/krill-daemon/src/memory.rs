//! Per-process memory sampling and session totals.

use std::{fmt, io, process};

pub use krill_protocol::api::MemSample;
use krill_protocol::api::{DaemonMemoryResult, HolderMemory, ProcessMemory};

use crate::runtime::Runtime;

mod measure;
mod measure_client;
pub use measure::measure;

/// Why a process could not be sampled.
#[derive(Debug)]
pub enum MemError {
    /// The platform does not provide a supported process sampler.
    Unsupported,
    /// The process could not be queried or its counters could not be decoded.
    Io(io::Error),
}

impl fmt::Display for MemError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unsupported => f.write_str("memory sampling is unsupported on this platform"),
            Self::Io(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for MemError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Unsupported => None,
            Self::Io(error) => Some(error),
        }
    }
}

impl From<io::Error> for MemError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

/// Reads the current memory counters of the requested process.
///
/// # Errors
///
/// Returns an error when sampling is unsupported or the PID cannot be sampled.
pub fn sample(pid: u32) -> Result<MemSample, MemError> {
    crate::platform::sample(pid)
}

pub(crate) fn snapshot(runtime: &Runtime) -> Result<DaemonMemoryResult, MemError> {
    let pid = process::id();
    let core = ProcessMemory {
        pid,
        sample: sample(pid)?,
    };
    let mut holders = Vec::new();
    let mut total_footprint_kib = core.sample.footprint_kib;
    let mut total_pss_kib = core.sample.pss_kib;
    for holder in runtime.holders() {
        let sample = sample(holder.pid)?;
        total_footprint_kib = add(total_footprint_kib, sample.footprint_kib);
        total_pss_kib = add(total_pss_kib, sample.pss_kib);
        holders.push(HolderMemory {
            process: ProcessMemory {
                pid: holder.pid,
                sample,
            },
            build: holder.build_id,
        });
    }
    holders.sort_unstable_by_key(|holder| holder.process.pid);
    Ok(DaemonMemoryResult {
        core,
        holders,
        total_footprint_kib,
        total_pss_kib,
    })
}

fn add(total: Option<u64>, part: Option<u64>) -> Option<u64> {
    total
        .zip(part)
        .and_then(|(total, part)| total.checked_add(part))
}
