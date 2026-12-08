//! Linux process memory counters from procfs.

use std::fs;
use std::io;

use crate::memory::{MemError, MemSample};

pub(super) fn sample(pid: u32) -> Result<MemSample, MemError> {
    let rollup = fs::read_to_string(format!("/proc/{pid}/smaps_rollup"))?;
    Ok(MemSample {
        rss_kib: counter(&rollup, "Rss")?,
        footprint_kib: None,
        pss_kib: Some(counter(&rollup, "Pss")?),
    })
}

fn counter(rollup: &str, name: &str) -> io::Result<u64> {
    rollup
        .lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(key, _)| *key == name)
        .and_then(|(_, value)| {
            let mut fields = value.split_whitespace();
            match (fields.next(), fields.next(), fields.next()) {
                (Some(kib), Some("kB"), None) => kib.parse().ok(),
                _ => None,
            }
        })
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("invalid {name} in smaps_rollup"),
            )
        })
}
