use rayon::prelude::*;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const SLOTS: u8 = 64;
const PROBES: u8 = 4;
const MAX_BYTES: usize = 32 * 1024 * 1024;
const HEADER: usize = 72;
type Key = [u8; 32];

/// Where one raster for a given source and conversion is stored.
pub struct RasterSlot {
    path: PathBuf,
    key: Key,
    channels: usize,
}

/// Reads the open source file and rewinds it for the decoding that follows.
fn fingerprint(file: &mut File) -> io::Result<Key> {
    let mut hash = Sha256::new();
    const BLOCK: usize = 1024 * 1024;
    const WINDOW: usize = 16 * BLOCK;
    let mut left = file.metadata()?.len();
    if left < WINDOW as u64 {
        hash.update([0]);
        io::copy(file, &mut hash)?;
    } else {
        hash.update([1]);
        hash.update(left.to_le_bytes());
        let mut buffer = vec![0; WINDOW];
        while left > 0 {
            let n = left.min(WINDOW as u64) as usize;
            file.read_exact(&mut buffer[..n])?;
            let digests = buffer[..n]
                .par_chunks(BLOCK)
                .map(Sha256::digest)
                .collect::<Vec<_>>();
            for digest in digests {
                hash.update(digest);
            }
            left -= n as u64;
        }
        if file.read(&mut [0])? != 0 {
            return Err(io::Error::other("the source size changed"));
        }
    }
    file.rewind()?;
    Ok(hash.finalize().into())
}

impl RasterSlot {
    /// Decides the storage location from the source file, conversion variant and bytes per pixel channels.
    pub fn open(file: &mut File, variant: &str, channels: usize) -> io::Result<Option<Self>> {
        let Some(root) = std::env::var_os("VENGINE_SCENE_CACHE").filter(|v| !v.is_empty()) else {
            return Ok(None);
        };
        static EXE: OnceLock<Option<Key>> = OnceLock::new();
        let Some(exe) = EXE
            .get_or_init(|| fingerprint(&mut File::open(std::env::current_exe().ok()?).ok()?).ok())
        else {
            return Ok(None);
        };
        let key = Self::key(exe, fingerprint(file)?, variant, channels);
        let dir = PathBuf::from(root).join("vengine-prepare-v1");
        Ok(Some(Self {
            path: Self::select(&dir, &key),
            key,
            channels,
        }))
    }

    /// Finds the file matching key in dir, or picks an empty slot or the oldest file.
    fn select(dir: &Path, key: &Key) -> PathBuf {
        let slot = |offset| {
            let index = (key[0] % SLOTS + offset) % SLOTS;
            dir.join(format!("{index}.bin"))
        };
        let mut victim = None;
        for offset in 0..PROBES {
            let path = slot(offset);
            let Ok(mut file) = File::open(&path) else {
                return path;
            };
            let mut stored = [0; 32];
            if file.read_exact(&mut stored).is_err() || &stored == key {
                return path;
            }
            let modified = file.metadata().and_then(|m| m.modified()).ok();
            if victim.as_ref().is_none_or(|(age, _)| modified < *age) {
                victim = Some((modified, path));
            }
        }
        victim.map_or_else(|| slot(0), |(_, path)| path)
    }

    /// Combines the executable exe, the source, the conversion variant and the channel count channels.
    fn key(exe: &Key, source: Key, variant: &str, channels: usize) -> Key {
        Sha256::new()
            .chain_update(exe)
            .chain_update(source)
            .chain_update(channels.to_le_bytes())
            .chain_update(variant)
            .finalize()
            .into()
    }

    /// Computes the storable byte count when the pixel size w by h is valid.
    fn len(&self, w: u32, h: u32) -> Option<usize> {
        let bytes = (w as usize)
            .checked_mul(h as usize)?
            .checked_mul(self.channels)?;
        (1..=MAX_BYTES).contains(&bytes).then_some(bytes)
    }

    /// Verifies the size and checksum and restores the width, height and pixels.
    pub fn load(&self) -> Option<(u32, u32, Vec<u8>)> {
        let mut file = File::open(&self.path).ok()?;
        let mut header = [0; HEADER];
        file.read_exact(&mut header).ok()?;
        if header[..32] != self.key {
            return None;
        }
        let w = u32::from_le_bytes(header[32..36].try_into().ok()?);
        let h = u32::from_le_bytes(header[36..40].try_into().ok()?);
        let size = self.len(w, h)?;
        if file.metadata().ok()?.len() != (HEADER + size) as u64 {
            return None;
        }
        let mut pixels = vec![0; size];
        file.read_exact(&mut pixels).ok()?;
        let digest = Sha256::new()
            .chain_update(&header[..40])
            .chain_update(&pixels)
            .finalize();
        (digest[..] == header[40..]).then_some((w, h, pixels))
    }

    /// Atomically replaces pixels of size w by h within the same directory.
    pub fn save(&self, w: u32, h: u32, pixels: &[u8]) -> io::Result<()> {
        if self.len(w, h) != Some(pixels.len()) {
            return Ok(());
        }
        let dir = self
            .path
            .parent()
            .ok_or_else(|| io::Error::other("no cache folder"))?;
        fs::create_dir_all(dir)?;
        let mut file = tempfile::NamedTempFile::new_in(dir)?;
        let mut hash = Sha256::new();
        for part in [&self.key[..], &w.to_le_bytes(), &h.to_le_bytes()] {
            hash.update(part);
            file.write_all(part)?;
        }
        file.write_all(&hash.chain_update(pixels).finalize())?;
        file.write_all(pixels)?;
        file.persist(&self.path)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Includes the last partial block in the fingerprint and restores the position before decoding.
    #[test]
    fn fingerprints_partial_tail() {
        let mut file = tempfile::tempfile().unwrap();
        file.set_len(16 * 1024 * 1024 + 1).unwrap();
        let original = fingerprint(&mut file).unwrap();
        assert_eq!(file.stream_position().unwrap(), 0);
        file.seek(io::SeekFrom::End(-1)).unwrap();
        file.write_all(&[1]).unwrap();
        file.rewind().unwrap();
        assert_ne!(original, fingerprint(&mut file).unwrap());
    }

    /// Checks that four results sharing the same first slot do not overwrite each other.
    #[test]
    fn colliding_slots() {
        let dir = tempfile::tempdir().unwrap();
        for index in 0..PROBES {
            let mut key = [0; 32];
            key[1] = index;
            let path = RasterSlot::select(dir.path(), &key);
            assert!(!path.exists());
            fs::write(path, key).unwrap();
        }
        for index in 0..PROBES {
            let mut key = [0; 32];
            key[1] = index;
            assert_eq!(fs::read(RasterSlot::select(dir.path(), &key)).unwrap(), key);
        }
    }

    /// Checks source and size changes, slot collisions, truncated files and corrupted pixels.
    #[test]
    fn validates_raster() {
        let dir = tempfile::tempdir().unwrap();
        let key = RasterSlot::key(&[1; 32], [2; 32], "cover:2:1", 4);
        assert_ne!(key, RasterSlot::key(&[1; 32], [2; 32], "contain:2:1", 4));
        assert_ne!(key, RasterSlot::key(&[1; 32], [3; 32], "cover:2:1", 4));
        let mut slot = RasterSlot {
            path: dir.path().join("test"),
            key,
            channels: 4,
        };
        assert_eq!(slot.len(u32::MAX, u32::MAX), None);
        slot.save(2, 1, &[8; 8]).unwrap();
        assert_eq!(slot.load(), Some((2, 1, vec![8; 8])));
        slot.key[1] ^= 1;
        assert!(slot.load().is_none());
        slot.key = key;
        let mut data = fs::read(&slot.path).unwrap();
        data[HEADER] ^= 1;
        fs::write(&slot.path, &data).unwrap();
        assert!(slot.load().is_none());
        fs::write(&slot.path, &data[..HEADER]).unwrap();
        assert!(slot.load().is_none());
    }
}
