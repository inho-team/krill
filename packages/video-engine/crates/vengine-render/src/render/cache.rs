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

/// 값 value에서 base 기준으로 실제 참조하는 파일의 내용을 hash에 반영한다.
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
                    "외부 타일과 3D 장면은 캐시를 사용하지 않는다",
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

/// 회차 p에서 실행 파일과 테마 리소스의 지문을 계산한다.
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

/// 회차 p의 프레임별 키에 음원 지문 inputs, 장면 번호 표시 numbers, 렌더러 지문 common을 반영한다.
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
    /// 폴더가 지정된 경우 회차 p와 음원 지문 inputs, 번호 표시 numbers로 재사용을 준비한다.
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
                eprintln!("장면 캐시를 열 수 없다 ({}): {e}", dir.display());
                None
            }
        }
    }

    /// frame 번호와 format 입력 형식에 해당하는 저장 위치, 키, 원본 길이를 반환한다.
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

/// path에서 key와 일치하고 전체 크기 limit, 로그 크기 max_log 이하인 검증된 본문을 읽는다.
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

/// path에 있는 프레임이 key와 일치하면 bytes 길이의 픽셀과 검수 기록을 복원한다.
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

/// data의 픽셀과 로그에 key 및 체크섬을 붙이고 쓰기가 끝나면 path를 교체한다.
fn write(path: &Path, key: Key, data: &PreparedFrame) -> io::Result<()> {
    let log = serde_json::to_vec(&(&data.1, data.2))?;
    if log.len() > MAX_LOG {
        return Err(io::Error::other("프레임 로그가 너무 크다"));
    }
    let compressed = lz4_flex::block::compress(&data.0);
    publish(path, key, &log, &compressed)
}

/// path에 key와 검수 기록 log, 영상 바이트 compressed를 원자적으로 저장한다.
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

/// 독립 인코딩을 선택하면 FFmpeg 빌드 정보와 병렬도를 키에 반영한다.
fn encoder_key() -> Option<Key> {
    match std::env::var("VENGINE_SEGMENT_CACHE").as_deref() {
        Ok("on") => {}
        Err(_) | Ok("" | "off") => return None,
        Ok(value) => {
            eprintln!("지원하지 않는 VENGINE_SEGMENT_CACHE 값 {value}, 구간 캐시를 끈다");
            return None;
        }
    }
    ffmpeg_key()
}

/// FFmpeg 빌드 정보와 병렬도를 해시한다.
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
    /// range 안의 모든 프레임 키와 인코더 정보를 결합해 저장 경로와 검증 키를 구한다.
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
    /// range의 파일과 글자 상자를 검증한 뒤 이번 렌더 전용 path에 복원한다.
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

    /// range의 글자 정보 boxes와 무음 구간 path를 크기 제한 안에서만 저장한다.
    fn save(&self, range: std::ops::Range<u32>, path: &Path, boxes: &SegmentLog) {
        let Some((slot, key)) = self.segment(range) else {
            return;
        };
        let result = (|| -> io::Result<()> {
            let log = serde_json::to_vec(boxes)?;
            if log.len() > MAX_SEGMENT_LOG
                || fs::metadata(path)?.len() > (MAX_SEGMENT - log.len()) as u64
            {
                return Err(io::Error::other("구간 크기 제한 초과"));
            }
            publish(&slot, key, &log, &fs::read(path)?)
        })();
        if let Err(e) = result {
            self.failures.fetch_add(1, Relaxed);
            eprintln!("구간 캐시 저장 실패 ({}): {e}", slot.display());
        }
    }
}

const MAX_AUDIO_BYTES: usize = 128 * 1024 * 1024;

struct Track {
    path: PathBuf,
    key: Key,
}

/// 믹스 wav, 인코더 encoder, 음량과 피크 targets가 모두 일치할 때만 재사용한다.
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
    /// 검증한 AAC 트랙을 렌더별 path에 복원한다.
    fn restore(&self, path: &Path) -> bool {
        payload(&self.path, self.key, MAX_AUDIO_BYTES, 0)
            .is_some_and(|(bytes, _)| fs::write(path, bytes).is_ok())
    }

    /// path의 AAC 트랙과 키를 한 파일로 교체한다.
    fn save(&self, path: &Path) -> io::Result<()> {
        let size = fs::metadata(path)?.len();
        if size == 0 || size > MAX_AUDIO_BYTES as u64 {
            return Err(io::Error::other("AAC 트랙 크기가 허용 범위를 벗어났다"));
        }
        publish(&self.path, self.key, &[], &fs::read(path)?)
    }
}

impl FrameCache for Cache {
    /// 최종 믹스 wav와 음량 정책, 인코더 버전으로 음성 캐시를 준비한다.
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
    /// 인코더 키를 구한 경우에만 독립 구간을 사용한다.
    fn segments(&self) -> Option<&dyn SegmentCache> {
        self.encoder.map(|_| self as &dyn SegmentCache)
    }
    /// frame과 format 입력 형식이 일치하고 검증에 성공한 경우에만 재사용 횟수를 센다.
    fn load(&self, frame: u32, format: FrameInputFormat) -> Option<PreparedFrame> {
        let (path, key, bytes) = self.slot(frame, format)?;
        let result = read(&path, key, bytes)?;
        self.hits.fetch_add(1, Relaxed);
        Some(result)
    }
    /// frame과 format 입력 형식에 맞는 data를 저장하며 저장 오류가 나도 렌더를 계속한다.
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
                    eprintln!("캐시 저장 실패 ({}): {e}", path.display());
                }
            }
        }
    }
}

impl Drop for Cache {
    /// 이번 렌더에서 재사용하고 저장한 프레임 수와 저장 실패 횟수를 출력한다.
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

    /// 믹스와 정책 및 인코더 변경, 손상된 AAC 파일을 구별한다.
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

    /// 구간 키, 인코더 변경과 손상 시 해당 구간만 다시 만들도록 검증한다.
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

    /// 로그와 픽셀이 함께 복원되고 다른 키, 잘린 파일, 손상된 바이트는 무시되는지 검사한다.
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

    /// 두 장면 사이의 전환과 자막, 원본 이미지, 공통 설정이 바뀌는 범위를 대조한다.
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
