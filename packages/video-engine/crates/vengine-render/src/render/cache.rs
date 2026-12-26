use super::Prepared;
use crate::proof;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use vengine_core::encode::FrameInputFormat;
use vengine_core::render::{AudioCache, FrameCache, PreparedFrame, SegmentCache, SegmentLog};
use vengine_core::transition;

const HEADER: usize = 68;
const MAX_LOG: usize = 4 * 1024 * 1024;
type Key = [u8; 32];

pub(super) struct Cache {
    encoder: Option<Key>,
    dir: PathBuf,
    keys: Vec<Key>,
    pixels: usize,
    hits: AtomicUsize,
    writes: AtomicUsize,
    failures: AtomicUsize,
}

/// Adds the contents of the files that value actually refers to, relative to base, to hash.
fn assets(value: &Value, base: &Path, hash: &mut Sha256) -> io::Result<()> {
    match value {
        Value::Array(items) => {
            for item in items {
                assets(item, base, hash)?;
            }
        }
        Value::Object(fields) => {
            if fields.contains_key("imagery")
                || matches!(
                    fields.get("kind").and_then(Value::as_str),
                    Some("model3d" | "cinematic")
                )
            {
                return Err(io::Error::other(
                    "external tiles and 3D scenes do not use the cache",
                ));
            }
            if fields.get("kind").and_then(Value::as_str) == Some("map") {
                let root = vengine_map::cache_dir().map_err(io::Error::other)?;
                for file in [vengine_map::COUNTRIES_FILE, vengine_map::SHADE_FILE] {
                    let path = root.join(file);
                    if path.is_file() {
                        hash.update(proof::digest(&path)?);
                    }
                }
            }
            for item in fields.values() {
                assets(item, base, hash)?;
            }
        }
        Value::String(text) => {
            let path = base.join(text);
            if path.is_file() {
                hash.update(proof::digest(&path)?);
            }
        }
        _ => {}
    }
    Ok(())
}

/// Computes the fingerprint of the executable and theme resources for episode p.
fn renderer(p: &Prepared) -> io::Result<Sha256> {
    let mut common = Sha256::new();
    common.update(proof::digest(&std::env::current_exe()?)?);

    let theme = &p.theme;
    common.update(format!("{theme:?}"));
    for path in [
        Some(&theme.font.medium),
        Some(&theme.font.bold),
        Some(&theme.font.extrabold),
        theme.signature.logo.as_ref(),
        theme.book.paper.as_ref(),
        theme.book.desk.as_ref(),
        theme.book.leather.as_ref(),
    ]
    .into_iter()
    .flatten()
    {
        if path.is_file() {
            common.update(proof::digest(path)?);
        }
    }
    Ok(common)
}

/// Adds the audio fingerprint inputs, the scene number display numbers and the renderer fingerprint common to the per-frame keys of episode p.
fn keys(p: &Prepared, inputs: &str, numbers: bool, mut common: Sha256) -> io::Result<Vec<Key>> {
    common.update(inputs);
    let ep = &p.ep;
    let mut global = ep.clone();
    global.scenes.clear();
    let captions = global
        .lines
        .iter_mut()
        .map(|line| std::mem::take(&mut line.caption))
        .collect::<Vec<_>>();
    let spans = p.tl.scene_spans();
    let transitions = transition::resolve(ep, &p.theme);
    let boxed: Vec<_> = ep
        .scenes
        .iter()
        .filter(|s| matches!(s.kind.as_str(), "image" | "footage") && s.body["caption_box"] == true)
        .flat_map(|s| &s.lines)
        .collect();
    let settings = serde_json::to_value((&global, &p.credits, &spans, numbers, boxed))?;
    common.update(serde_json::to_vec(&settings)?);
    assets(&settings, &p.base, &mut common)?;
    let mut scenes = Vec::<Key>::new();
    for (i, scene) in ep.scenes.iter().enumerate() {
        let mut hash = common.clone();
        hash.update(i.to_le_bytes());
        let value = serde_json::to_value(scene)?;
        hash.update(serde_json::to_vec(&value)?);
        assets(&value, &p.base, &mut hash)?;
        scenes.push(hash.finalize().into());
    }
    let fps = ep.format.fps;
    let count = (p.tl.total as f64 * fps as f64 - 1e-3).ceil() as u32;
    let mut keys = Vec::new();
    for frame in 0..count {
        let t = frame as f32 / fps as f32;
        let mut hash = Sha256::new();
        hash.update(frame.to_le_bytes());
        hash.update(scenes[p.tl.scene_at(t)]);
        if let Some(b) = transition::blend_at(t, &spans, &transitions) {
            hash.update(scenes[b.from]);
            hash.update(scenes[b.to]);
            hash.update(format!("{:?}", transitions[b.to]));
        }
        if let Some(i) =
            p.tl.lines
                .iter()
                .position(|l| t >= l.start && t < l.end + ep.timing.added_gap() * 0.6)
        {
            hash.update(serde_json::to_vec(&captions[i])?);
        }
        keys.push(hash.finalize().into());
    }
    Ok(keys)
}

impl Cache {
    /// When a folder is given, prepares reuse from episode p, the audio fingerprint inputs and the number display numbers.
    pub(super) fn open(p: &Prepared, inputs: &str, numbers: bool) -> Option<Self> {
        let root = std::env::var_os("VENGINE_SCENE_CACHE").filter(|v| !v.is_empty())?;
        let dir = PathBuf::from(root).join("vengine-frames-v1");
        let (w, h) = p.ep.format.aspect.size();
        match fs::create_dir_all(&dir).and_then(|_| keys(p, inputs, numbers, renderer(p)?)) {
            Ok(keys) => Some(Self {
                encoder: encoder_key(),
                dir,
                keys,
                pixels: w as usize * h as usize,
                hits: 0.into(),
                writes: 0.into(),
                failures: 0.into(),
            }),
            Err(e) => {
                eprintln!("cannot open the scene cache ({}): {e}", dir.display());
                None
            }
        }
    }

    /// Returns the storage location, key and original length for the frame number and input format.
    fn slot(&self, frame: u32, format: FrameInputFormat) -> Option<(PathBuf, Key, usize)> {
        let mut key = *self.keys.get(frame as usize)?;
        let yuv = !matches!(format, FrameInputFormat::Rgba);
        key[0] ^= u8::from(yuv);
        let bytes = if yuv {
            self.pixels * 3 / 2
        } else {
            self.pixels * 4
        };
        Some((self.dir.join(format!("{frame}.lz4")), key, bytes))
    }
}

/// Reads a verified body from path that matches key, with total size up to limit and log size up to max_log.
fn payload(path: &Path, key: Key, limit: usize, max_log: usize) -> Option<(Vec<u8>, usize)> {
    let mut file = File::open(path).ok()?;
    let mut header = [0; HEADER];
    file.read_exact(&mut header).ok()?;
    if header[..32] != key {
        return None;
    }
    let len = u32::from_le_bytes(header[64..].try_into().ok()?) as usize;

    let size = usize::try_from(file.metadata().ok()?.len())
        .ok()?
        .checked_sub(HEADER)?;
    if len > max_log || size > limit || len >= size {
        return None;
    }
    let mut data = vec![0; size];
    file.read_exact(&mut data).ok()?;
    let digest = Sha256::new()
        .chain_update(key)
        .chain_update(&header[64..])
        .chain_update(&data)
        .finalize();
    if digest[..] != header[32..64] {
        return None;
    }
    Some((data, len))
}

/// When the frame at path matches key, restores the pixels of length bytes and the review record.
fn read(path: &Path, key: Key, bytes: usize) -> Option<PreparedFrame> {
    let limit = MAX_LOG + lz4_flex::block::get_maximum_output_size(bytes);
    let (data, len) = payload(path, key, limit, MAX_LOG)?;
    let (boxes, n): (Vec<vengine_core::TextBox>, usize) =
        serde_json::from_slice(&data[..len]).ok()?;
    if n > boxes.len() {
        return None;
    }
    let mut pixels = vec![0; bytes];
    let count = lz4_flex::block::decompress_into(&data[len..], &mut pixels).ok()?;
    (count == bytes).then_some((pixels, boxes, n))
}

/// Adds key and a checksum to the pixels and log of data, and replaces path once writing is done.
fn write(path: &Path, key: Key, data: &PreparedFrame) -> io::Result<()> {
    let log = serde_json::to_vec(&(&data.1, data.2))?;
    if log.len() > MAX_LOG {
        return Err(io::Error::other("the frame log is too large"));
    }
    let compressed = lz4_flex::block::compress(&data.0);
    publish(path, key, &log, &compressed)
}

/// Atomically stores key, the review record log and the video bytes compressed at path.
fn publish(path: &Path, key: Key, log: &[u8], compressed: &[u8]) -> io::Result<()> {
    let len = (log.len() as u32).to_le_bytes();
    let digest = Sha256::new()
        .chain_update(key)
        .chain_update(len)
        .chain_update(log)
        .chain_update(compressed)
        .finalize();
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let tmp = path.with_extension(format!(
        "{}-{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, Relaxed)
    ));
    let mut file = File::create_new(&tmp)?;
    let result = (|| {
        for part in [&key[..], &digest, &len, log, compressed] {
            file.write_all(part)?;
        }
        drop(file);
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

const MAX_SEGMENT: usize = 128 * 1024 * 1024;
const MAX_SEGMENT_LOG: usize = 16 * 1024 * 1024;

/// When independent encoding is selected, adds the FFmpeg build information and parallelism to the key.
fn encoder_key() -> Option<Key> {
    match std::env::var("VENGINE_SEGMENT_CACHE").as_deref() {
        Ok("on") => {}
        Err(_) | Ok("" | "off") => return None,
        Ok(value) => {
            eprintln!(
                "unsupported VENGINE_SEGMENT_CACHE value {value}, turning the segment cache off"
            );
            return None;
        }
    }
    ffmpeg_key()
}

/// Hashes the FFmpeg build information and parallelism.
fn ffmpeg_key() -> Option<Key> {
    let version = std::process::Command::new("ffmpeg")
        .arg("-version")
        .output()
        .ok()?;
    version.status.success().then(|| {
        Sha256::new()
            .chain_update(version.stdout)
            .chain_update(
                std::thread::available_parallelism()
                    .map_or(0, usize::from)
                    .to_le_bytes(),
            )
            .finalize()
            .into()
    })
}

impl Cache {
    /// Combines all frame keys in range and the encoder information into the storage path and verification key.
    fn segment(&self, range: std::ops::Range<u32>) -> Option<(PathBuf, Key)> {
        let mut hash = Sha256::new().chain_update(self.encoder?);
        for key in self.keys.get(range.start as usize..range.end as usize)? {
            hash.update(key);
        }
        Some((
            self.dir.join(format!("segment-{}.bin", range.start)),
            hash.finalize().into(),
        ))
    }
}

impl SegmentCache for Cache {
    /// Verifies the file and text boxes for range, then restores it to path, which belongs to this render only.
    fn restore(&self, range: std::ops::Range<u32>, path: &Path) -> Option<SegmentLog> {
        let (slot, key) = self.segment(range.clone())?;
        let (data, len) = payload(&slot, key, MAX_SEGMENT, MAX_SEGMENT_LOG)?;
        let boxes: SegmentLog = serde_json::from_slice(&data[..len]).ok()?;
        if boxes.len() != range.len() || boxes.iter().any(|(items, n)| *n > items.len()) {
            return None;
        }
        fs::write(path, &data[len..]).ok()?;
        Some(boxes)
    }

    /// Stores the text information boxes and the silent segment path for range only within the size limit.
    fn save(&self, range: std::ops::Range<u32>, path: &Path, boxes: &SegmentLog) {
        let Some((slot, key)) = self.segment(range) else {
            return;
        };
        let result = (|| -> io::Result<()> {
            let log = serde_json::to_vec(boxes)?;
            if log.len() > MAX_SEGMENT_LOG
                || fs::metadata(path)?.len() > (MAX_SEGMENT - log.len()) as u64
            {
                return Err(io::Error::other("segment size limit exceeded"));
            }
            publish(&slot, key, &log, &fs::read(path)?)
        })();
        if let Err(e) = result {
            self.failures.fetch_add(1, Relaxed);
            eprintln!(
                "failed to store the segment cache ({}): {e}",
                slot.display()
            );
        }
    }
}

const MAX_AUDIO_BYTES: usize = 128 * 1024 * 1024;

struct Track {
    path: PathBuf,
    key: Key,
}

/// Reuses only when the mix wav, encoder, and loudness and peak targets all match.
fn track_key(wav: &Path, encoder: Key, targets: (f64, f64)) -> io::Result<Key> {
    let mut hash = Sha256::new()
        .chain_update(encoder)
        .chain_update(proof::digest(&std::env::current_exe()?)?)
        .chain_update(targets.0.to_le_bytes())
        .chain_update(targets.1.to_le_bytes());
    io::copy(&mut File::open(wav)?, &mut hash)?;
    Ok(hash.finalize().into())
}

impl AudioCache for Track {
    /// Restores the verified AAC track to the per-render path.
    fn restore(&self, path: &Path) -> bool {
        payload(&self.path, self.key, MAX_AUDIO_BYTES, 0)
            .is_some_and(|(bytes, _)| fs::write(path, bytes).is_ok())
    }

    /// Replaces the AAC track at path and its key as one file.
    fn save(&self, path: &Path) -> io::Result<()> {
        let size = fs::metadata(path)?.len();
        if size == 0 || size > MAX_AUDIO_BYTES as u64 {
            return Err(io::Error::other(
                "the AAC track size is out of the allowed range",
            ));
        }
        publish(&self.path, self.key, &[], &fs::read(path)?)
    }
}

impl FrameCache for Cache {
    /// Prepares the audio cache from the final mix wav, loudness policy and encoder version.
    fn audio(&self, wav: &Path) -> Option<Box<dyn AudioCache>> {
        let key = track_key(
            wav,
            self.encoder.or_else(ffmpeg_key)?,
            vengine_core::encode::targets(),
        )
        .ok()?;
        Some(Box::new(Track {
            path: self.dir.join("audio.bin"),
            key,
        }))
    }
    /// Uses independent segments only when the encoder key is known.
    fn segments(&self) -> Option<&dyn SegmentCache> {
        self.encoder.map(|_| self as &dyn SegmentCache)
    }
    /// Counts a reuse only when frame and format match and verification succeeds.
    fn load(&self, frame: u32, format: FrameInputFormat) -> Option<PreparedFrame> {
        let (path, key, bytes) = self.slot(frame, format)?;
        let result = read(&path, key, bytes)?;
        self.hits.fetch_add(1, Relaxed);
        Some(result)
    }
    /// Stores data for frame and format, and continues the render even on a storage error.
    fn store(&self, frame: u32, format: FrameInputFormat, data: &PreparedFrame) {
        let Some((path, key, _)) = self.slot(frame, format) else {
            return;
        };
        match write(&path, key, data) {
            Ok(()) => {
                self.writes.fetch_add(1, Relaxed);
            }
            Err(e) => {
                if self.failures.fetch_add(1, Relaxed) == 0 {
                    eprintln!("failed to store the cache ({}): {e}", path.display());
                }
            }
        }
    }
}

impl Drop for Cache {
    /// Prints how many frames were reused and stored in this render and how many failed to store.
    fn drop(&mut self) {
        eprintln!(
            "scene_cache hits={} writes={} errors={}",
            self.hits.load(Relaxed),
            self.writes.load(Relaxed),
            self.failures.load(Relaxed)
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Distinguishes changes in the mix, policy and encoder, and a damaged AAC file.
    #[test]
    fn audio_integrity() {
        let dir = tempfile::tempdir().unwrap();
        let wav = dir.path().join("mix.wav");
        let aac = dir.path().join("audio.m4a");
        fs::write(&wav, b"mix").unwrap();
        fs::write(&aac, b"encoded").unwrap();
        let key = track_key(&wav, [1; 32], (-14., -1.5)).unwrap();
        let slot = Track {
            path: dir.path().join("audio.bin"),
            key,
        };
        assert!(!slot.restore(&aac));
        slot.save(&aac).unwrap();
        fs::remove_file(&aac).unwrap();
        assert!(slot.restore(&aac));
        assert_eq!(fs::read(&aac).unwrap(), b"encoded");
        assert_ne!(key, track_key(&wav, [2; 32], (-14., -1.5)).unwrap());
        assert_ne!(key, track_key(&wav, [1; 32], (-15., -1.5)).unwrap());
        fs::write(&wav, b"Mix").unwrap();
        assert_ne!(key, track_key(&wav, [1; 32], (-14., -1.5)).unwrap());
        let mut data = fs::read(&slot.path).unwrap();
        *data.last_mut().unwrap() ^= 1;
        fs::write(&slot.path, data).unwrap();
        assert!(!slot.restore(&aac));
    }

    /// Verifies segment keys so that only the affected segment is made again after an encoder change or damage.
    #[test]
    fn segment_integrity() {
        let dir = tempfile::tempdir().unwrap();
        let mut cache = Cache {
            dir: dir.path().to_owned(),
            encoder: Some([1; 32]),
            keys: vec![[2; 32], [3; 32], [4; 32]],
            pixels: 1,
            hits: 0.into(),
            writes: 0.into(),
            failures: 0.into(),
        };
        let movie = dir.path().join("part.mp4");
        fs::write(&movie, b"video").unwrap();
        cache.save(0..2, &movie, &vec![(vec![], 0); 2]);
        fs::remove_file(&movie).unwrap();
        cache.keys[2][0] ^= 1;
        assert_eq!(cache.restore(0..2, &movie).unwrap().len(), 2);
        assert_eq!(fs::read(&movie).unwrap(), b"video");
        assert!(cache.restore(0..1, &movie).is_none());
        cache.keys[1][0] ^= 1;
        assert!(cache.restore(0..2, &movie).is_none());
        cache.keys[1][0] ^= 1;
        cache.encoder = Some([9; 32]);
        assert!(cache.restore(0..2, &movie).is_none());
        cache.encoder = Some([1; 32]);
        let (path, _) = cache.segment(0..2).unwrap();
        let mut bytes = fs::read(&path).unwrap();
        *bytes.last_mut().unwrap() ^= 1;
        fs::write(&path, bytes).unwrap();
        assert!(cache.restore(0..2, &movie).is_none());
    }

    /// Checks that the log and pixels are restored together and that different keys, truncated files and damaged bytes are ignored.
    #[test]
    fn validates_pixels_and_boxes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("frame");
        let key = [5; 32];
        let text = vengine_core::TextBox {
            frame: 42,
            x: 1.25,
            y: 0.,
            w: 100.,
            h: 40.,
            px: 30.,
            lines: 1,
            kind: vengine_core::BoxKind::Scene,
        };
        let frame = (vec![7; 128], vec![text], 1);
        write(&path, key, &frame).unwrap();
        let (pixels, boxes, n) = read(&path, key, 128).unwrap();
        assert_eq!(pixels, frame.0);
        assert_eq!((n, boxes[0].frame, boxes[0].x), (1, 42, 1.25));
        assert!(read(&path, [6; 32], 128).is_none());
        assert!(read(&path, key, 256).is_none());
        let mut bytes = fs::read(&path).unwrap();
        *bytes.last_mut().unwrap() ^= 1;
        fs::write(&path, &bytes).unwrap();
        assert!(read(&path, key, 128).is_none());
        fs::write(&path, &bytes[..10]).unwrap();
        assert!(read(&path, key, 128).is_none());
        write(&path, key, &frame).unwrap();
        assert!(read(&path, key, 128).is_some());
    }

    /// Compares how far changes to the transition between two scenes, subtitles, the source image and shared settings reach.
    #[test]
    fn invalidates_scene_and_both_sides_of_transition() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().to_owned();
        for id in ["a", "b"] {
            super::super::write_wav(
                &vec![0.; vengine_core::wav::SAMPLE_RATE_HZ as usize],
                &base.join(format!("{id}.wav")),
            )
            .unwrap();
        }
        let ep=serde_json::from_value(serde_json::json!({
            "channel":"test","format":{"aspect":"16:9","fps":30},
            "timing":{"lead_in":0,"gap":0,"outro":0},
            "lines":[{"id":"a","narration":"a"},{"id":"b","narration":"b","caption":[["b","w"]]}],
            "scenes":[{"kind":"image","file":"image.png","lines":["a"]},{"kind":"board","lines":["b"],"transition":{"type":"dissolve","dur":0.5}}]
        })).unwrap();
        let tl = vengine_core::Timeline::build(&ep, &base).unwrap();
        let mut p = Prepared {
            ep,
            tl,
            theme: Default::default(),
            base: base.clone(),
            audio_dir: base.clone(),
            json_dir: base.clone(),
            credits: vec![],
            episode_sha256: String::new(),
            scenes: vec![],
            top: None,
            overlays: vec![],
        };
        let image = base.join("image.png");
        fs::write(&image, b"one").unwrap();
        let original = keys(&p, "audio", true, Sha256::new()).unwrap();
        fs::write(&image, b"two").unwrap();
        let changed = keys(&p, "audio", true, Sha256::new()).unwrap();
        assert_ne!(original[3], changed[3]);
        assert_ne!(original[31], changed[31]);
        assert_eq!(original[50], changed[50]);
        p.ep.scenes[1].body["label"] = "new".into();
        let edited = keys(&p, "audio", true, Sha256::new()).unwrap();
        assert_eq!(changed[3], edited[3]);
        assert_ne!(changed[29], edited[29]);
        assert_ne!(changed[50], edited[50]);
        p.ep.lines[1].caption[0].0 = "text".into();
        let caption = keys(&p, "audio", true, Sha256::new()).unwrap();
        assert_eq!(edited[3], caption[3]);
        assert_ne!(edited[50], caption[50]);
        assert_ne!(
            caption[3],
            keys(&p, "audio", false, Sha256::new()).unwrap()[3]
        );
        assert_ne!(caption[3], keys(&p, "new", true, Sha256::new()).unwrap()[3]);
    }
}
