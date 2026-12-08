// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/runtime/persistence.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/paths.rs, Apache-2.0.

use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Write};
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::TermId;
use super::terminals::Record;

#[derive(Deserialize, Serialize)]
pub(super) struct Saved {
    pub(super) next_id: u32,
    pub(super) generation: u64,
    pub(super) terminals: BTreeMap<TermId, Record>,
}

impl Saved {
    pub(super) fn load(path: &Path) -> io::Result<Self> {
        match fs::read(path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(io::Error::other),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Self {
                next_id: 1,
                generation: 0,
                terminals: BTreeMap::new(),
            }),
            Err(error) => Err(error),
        }
    }

    pub(super) fn save(&self, path: &Path) -> io::Result<()> {
        let tmp = path.with_extension("tmp");
        match fs::remove_file(&tmp) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
        let mut file = crate::platform::private_file(&tmp)?;
        serde_json::to_writer(&mut file, self).map_err(io::Error::other)?;
        file.flush()?;
        file.sync_all()?;
        fs::rename(tmp, path)
    }
}
