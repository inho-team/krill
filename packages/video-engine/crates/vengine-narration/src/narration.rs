use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use vengine_core::words::{self, LineWords};
use vengine_core::{Episode, Error, Line, read_mono48};

use crate::align::{self, LineAlign, Word};

type Result<T> = std::result::Result<T, Error>;

const RATE: u32 = vengine_core::wav::SAMPLE_RATE_HZ;
pub const DEFAULT_MODEL: &str = "~/.cache/video-engine/whisper/ggml-large-v3-turbo-q5_0.bin";
pub const TTS_MODEL: &str = "gemini-3.8-flash-tts";
pub const LOW_SCORE: f32 = 0.8;
const SILENCE_DB: f32 = -45.0;
const KEEP_SILENCE: f32 = 0.05;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SplitEntry {
    pub id: String,
    pub start: f32,
    pub end: f32,
    pub score: f32,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub patched: bool,
}

fn expand(p: &Path) -> Result<PathBuf> {
    match p.strip_prefix("~") {
        Ok(rest) => {
            let home = std::env::var_os("HOME")
                .filter(|h| !h.is_empty())
                .ok_or_else(|| {
                    Error::Audio("HOME이 설정돼 있지 않아 ~ 경로를 풀 수 없다".into())
                })?;
            Ok(PathBuf::from(home).join(rest))
        }
        Err(_) => Ok(p.to_path_buf()),
    }
}

/// 명시한 model 경로, 환경 설정, 기본 모델 순으로 찾는다.
fn resolve_model(model: Option<&Path>) -> Result<PathBuf> {
    if let Some(m) = model {
        return expand(m);
    }
    if let Some(path) = std::env::var_os("WHISPER_MODEL").filter(|path| !path.is_empty()) {
        return expand(Path::new(&path));
    }
    if let Some(directory) = std::env::var_os("VENGINE_CACHE_DIR").filter(|path| !path.is_empty()) {
        let name = Path::new(DEFAULT_MODEL)
            .file_name()
            .ok_or_else(|| Error::Audio("기본 모델 경로에 파일 이름이 없다".into()))?;
        return Ok(PathBuf::from(directory).join("whisper").join(name));
    }
    expand(Path::new(DEFAULT_MODEL))
}

fn load_episode(path: &Path) -> Result<Episode> {
    Ok(serde_json::from_str(&std::fs::read_to_string(path)?)?)
}

fn run(cmd: &mut Command, what: &str) -> Result<()> {
    let out = cmd
        .output()
        .map_err(|e| Error::Audio(format!("{what} 실행 실패: {e}")))?;
    if !out.status.success() {
        return Err(Error::Audio(format!(
            "{what} 실패: {}",
            String::from_utf8_lossy(&out.stderr)
        )));
    }
    Ok(())
}

fn write_wav(samples: &[f32], path: &Path) -> Result<()> {
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: RATE,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(path, spec)?;
    for s in samples {
        w.write_sample((s * 32767.0).round().clamp(-32768.0, 32767.0) as i16)?;
    }
    w.finalize()?;
    Ok(())
}

/// whisper-cli로 단어 시각을 얻는다. whisper는 16kHz 모노만 받으므로 먼저 ffmpeg로 바꾼다.
fn transcribe(wav: &Path, model: &Path) -> Result<Vec<Word>> {
    let tmp = tempfile::tempdir()?;
    let wav16 = tmp.path().join("in16k.wav");
    run(
        Command::new("ffmpeg")
            .args(["-v", "error", "-y", "-i"])
            .arg(wav)
            .args(["-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le"])
            .arg(&wav16),
        "ffmpeg",
    )?;
    let prefix = tmp.path().join("out");
    let executable = std::env::var_os("WHISPER_BIN").filter(|path| !path.is_empty());
    let mut cmd = Command::new(
        executable
            .as_deref()
            .unwrap_or_else(|| "whisper-cli".as_ref()),
    );
    cmd.arg("-m")
        .arg(model)
        .args(["-l", "ko", "-ml", "1", "-sow", "-ojf", "-of"])
        .arg(&prefix)
        .arg("-f")
        .arg(&wav16);
    if let Err(Error::Audio(m)) = run(&mut cmd, "whisper-cli") {
        if executable.is_some() || !m.contains("실행 실패") {
            return Err(Error::Audio(m));
        }
        run(
            Command::new("/opt/homebrew/bin/whisper-cli")
                .arg("-m")
                .arg(model)
                .args(["-l", "ko", "-ml", "1", "-sow", "-ojf", "-of"])
                .arg(&prefix)
                .arg("-f")
                .arg(&wav16),
            "whisper-cli",
        )?;
    }
    align::parse_whisper_json(&std::fs::read_to_string(prefix.with_extension("json"))?)
}

/// 전체 WAV를 문장별로 잘라 `<audio_dir>/<id>.wav`와 `<audio_dir>/split.json`을 쓴다(render와 같은 `Episode::paths`).
/// 반환: 점수가 0.8 미만인 문장의 `id (점수)` 목록.
pub fn split(full: &Path, episode: &Path, model: Option<&Path>) -> Result<Vec<String>> {
    split_speaker(full, episode, model, None)
}

/// 대화형 회차에서 이 화자의 문장만 고른다. `speaker`가 None이면 전체 문장(한 사람 회차).
/// 대화형 회차(`speakers`)인데 화자를 주지 않거나, 한 사람 회차에 화자를 주면 오류다.
pub fn speaker_lines<'a>(ep: &'a Episode, speaker: Option<&str>) -> Result<Vec<&'a Line>> {
    match (speaker, ep.speakers.is_empty()) {
        (None, true) => Ok(ep.lines.iter().collect()),
        (None, false) => {
            let ids: Vec<&str> = ep.speakers.keys().map(String::as_str).collect();
            Err(Error::Audio(format!(
                "대화형 회차(speakers: {})는 화자마다 따로 합성하고 자른다. --speaker <id>를 준다",
                ids.join(", ")
            )))
        }
        (Some(s), true) => Err(Error::Audio(format!(
            "--speaker {s}: 이 회차에는 speakers가 없다"
        ))),
        (Some(s), false) => {
            if !ep.speakers.contains_key(s) {
                let ids: Vec<&str> = ep.speakers.keys().map(String::as_str).collect();
                return Err(Error::Audio(format!(
                    "없는 화자: {s}(있는 화자: {})",
                    ids.join(", ")
                )));
            }
            let picked: Vec<&Line> = ep
                .lines
                .iter()
                .filter(|l| l.speaker.as_deref() == Some(s))
                .collect();
            if picked.is_empty() {
                return Err(Error::Audio(format!("화자 {s}의 문장이 없다")));
            }
            Ok(picked)
        }
    }
}

/// `split`의 화자 버전. 대화형 회차는 화자마다 따로 합성한 전체 WAV를 그 화자의 문장으로만 정렬해 자른다.
/// 다른 화자의 `<id>.wav`와 split.json 항목은 그대로 두고, 이 화자의 항목만 바꿔 대본 순서로 다시 쓴다.
pub fn split_speaker(
    full: &Path,
    episode: &Path,
    model: Option<&Path>,
    speaker: Option<&str>,
) -> Result<Vec<String>> {
    let ep = load_episode(episode)?;
    if ep.lines.is_empty() {
        return Err(Error::Audio("episode에 문장이 없다".into()));
    }
    let lines = speaker_lines(&ep, speaker)?;
    let model = resolve_model(model)?;
    if !model.exists() {
        return Err(Error::Audio(format!(
            "whisper 모델이 없다: {}",
            model.display()
        )));
    }
    let samples = read_mono48(full)?;
    let words = transcribe(full, &model)?;
    if words.is_empty() {
        return Err(Error::Audio("whisper가 단어를 찾지 못했다".into()));
    }
    let scripts: Vec<String> = lines.iter().map(|l| l.narration.clone()).collect();
    let aligns = align::assign_lines(&scripts, &words);
    let cuts = align::cut_points(&samples, &aligns, &words);

    let total = samples.len() as f32 / RATE as f32;
    let first_start = (words[aligns[0].first].start - 0.15).max(0.0);
    let last_end = (words[aligns[aligns.len() - 1].last].end + 0.3).min(total);
    let mut bounds = vec![first_start];
    bounds.extend(cuts);
    bounds.push(last_end);

    let dir = ep.paths(episode).audio_dir;
    std::fs::create_dir_all(&dir)?;
    let mut entries = Vec::new();
    let mut low = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        let (a, b) = (bounds[i], bounds[i + 1].max(bounds[i]));
        let (sa, sb) = (
            ((a * RATE as f32) as usize).min(samples.len()),
            ((b * RATE as f32) as usize).min(samples.len()),
        );
        write_wav(&samples[sa..sb], &dir.join(format!("{}.wav", line.id)))?;
        let LineAlign { score, .. } = aligns[i];
        if score < LOW_SCORE {
            low.push(format!("{} ({score:.2})", line.id));
        }
        entries.push(SplitEntry {
            id: line.id.clone(),
            start: a,
            end: b,
            score,
            patched: false,
        });
    }
    if speaker.is_some() {
        let path = dir.join("split.json");
        let mut all: Vec<SplitEntry> = if path.exists() {
            serde_json::from_str(&std::fs::read_to_string(&path)?)?
        } else {
            Vec::new()
        };
        all.retain(|e| !entries.iter().any(|n: &SplitEntry| n.id == e.id));
        all.extend(entries);
        let order = |id: &str| {
            ep.lines
                .iter()
                .position(|l| l.id == id)
                .unwrap_or(usize::MAX)
        };
        all.sort_by_key(|e| order(&e.id));
        entries = all;
    }
    std::fs::write(
        dir.join("split.json"),
        serde_json::to_string_pretty(&entries)?,
    )?;
    let ids: Vec<String> = lines.iter().map(|l| l.id.clone()).collect();
    write_words(episode, Some(&ids), Some(&model))?;
    Ok(low)
}

/// 분할이 덮어쓸 녹음 파일의 이전 내용. 화자 검사에 실패하면 되돌린다.
pub struct Recordings(Vec<(PathBuf, Option<Vec<u8>>)>);

impl Recordings {
    /// 녹음 폴더 dir에서 문장 ids의 WAV·단어 시각과 split.json의 현재 내용을 기억한다.
    pub fn keep(dir: &Path, ids: &[String]) -> Result<Self> {
        let names = ids
            .iter()
            .flat_map(|id| [format!("{id}.wav"), format!("{id}.words.json")]);
        let paths = names
            .chain(["split.json".to_string()])
            .map(|name| dir.join(name));
        paths
            .map(|path| {
                let content = if path.exists() {
                    Some(std::fs::read(&path)?)
                } else {
                    None
                };
                Ok((path, content))
            })
            .collect::<Result<_>>()
            .map(Self)
    }

    /// 기억한 내용으로 되돌리고, 분할로 새로 생긴 파일은 지운다.
    pub fn restore(self) -> Result<()> {
        for (path, content) in self.0 {
            match content {
                Some(bytes) => std::fs::write(&path, bytes)?,
                None if path.exists() => std::fs::remove_file(&path)?,
                None => {}
            }
        }
        Ok(())
    }
}

/// 전체 WAV 기준 단어 가운데 시작이 문장 구간 [a, b)에 드는 것을 골라 문장 WAV 기준 시각(0..b−a)으로 바꾼다.
pub fn slice_words(id: &str, all: &[Word], a: f32, b: f32) -> LineWords {
    let len = (b - a).max(0.0);
    let words = all
        .iter()
        .filter(|w| w.start >= a - 0.05 && w.start < b)
        .map(|w| words::Word {
            text: w.text.clone(),
            start: (w.start - a).clamp(0.0, len),
            end: (w.end - a).clamp(0.0, len),
        })
        .collect();
    LineWords {
        id: id.to_string(),
        words,
    }
}

/// 문장 WAV(`<audio_dir>/<id>.wav`)마다 whisper로 단어 시각을 재서 `<audio_dir>/<id>.words.json`을 쓴다.
/// `ids`가 None이면 전체 문장. 쓴 파일 경로를 돌려준다.
pub fn write_words(
    episode: &Path,
    ids: Option<&[String]>,
    model: Option<&Path>,
) -> Result<Vec<PathBuf>> {
    let ep = load_episode(episode)?;
    let picked: Vec<String> = match ids {
        Some(ids) if !ids.is_empty() => {
            for id in ids {
                if !ep.lines.iter().any(|l| &l.id == id) {
                    return Err(Error::Audio(format!("없는 문장 id: {id}")));
                }
            }
            ids.to_vec()
        }
        _ => ep.lines.iter().map(|l| l.id.clone()).collect(),
    };
    let dir = ep.paths(episode).audio_dir;
    let missing: Vec<String> = picked
        .iter()
        .map(|id| dir.join(format!("{id}.wav")))
        .filter(|p| !p.exists())
        .map(|p| p.display().to_string())
        .collect();
    if !missing.is_empty() {
        return Err(Error::Audio(format!(
            "문장 WAV가 없다: {}",
            missing.join(", ")
        )));
    }
    let model = resolve_model(model)?;
    if !model.exists() {
        return Err(Error::Audio(format!(
            "whisper 모델이 없다: {}",
            model.display()
        )));
    }
    let mut out = Vec::new();
    for id in &picked {
        let ws = transcribe(&dir.join(format!("{id}.wav")), &model)?;
        let lw = LineWords {
            id: id.clone(),
            words: ws
                .into_iter()
                .map(|w| words::Word {
                    text: w.text,
                    start: w.start,
                    end: w.end,
                })
                .collect(),
        };
        out.push(words::save(&dir, &lw)?);
    }
    Ok(out)
}

/// 앞뒤 무음(−45 dBFS 미만, 10ms 창 RMS)을 50ms만 남기고 자른다.
pub fn trim_silence(samples: &[f32]) -> Result<Vec<f32>> {
    let (start, end) = speech_bounds(samples)?;
    let keep = (KEEP_SILENCE * RATE as f32) as usize;
    Ok(samples[start.saturating_sub(keep)..(end + keep).min(samples.len())].to_vec())
}

fn speech_bounds(samples: &[f32]) -> Result<(usize, usize)> {
    const WIN: usize = 480;
    let thr = 10f32.powf(SILENCE_DB / 20.0);
    let loud = |c: &[f32]| (c.iter().map(|v| v * v).sum::<f32>() / c.len() as f32).sqrt() >= thr;
    let first = samples.chunks(WIN).position(loud);
    let last = samples.chunks(WIN).rposition(loud);
    let (Some(f), Some(l)) = (first, last) else {
        return Err(Error::Audio("받은 WAV가 전부 무음이다".into()));
    };
    Ok((f * WIN, ((l + 1) * WIN).min(samples.len())))
}

/// 회차 episode의 문장 id를 녹음 take로 교체하고 원본과 교체 기록을 보존한다.
pub fn patch(episode: &Path, id: &str, take: &Path) -> Result<()> {
    let ep = load_episode(episode)?;
    if ep.audio.profile.is_some() {
        return Err(Error::Audio(
            "이 프로필은 문장별 교체 없이 전체를 다시 합성합니다".into(),
        ));
    }
    if !ep.lines.iter().any(|l| l.id == id) {
        return Err(Error::Audio(format!("없는 문장 id: {id}")));
    }
    let take = read_mono48(take)?;
    let dir = ep.paths(episode).audio_dir;
    std::fs::create_dir_all(&dir)?;
    let (wav, orig) = (
        dir.join(format!("{id}.wav")),
        dir.join(format!("{id}.orig.wav")),
    );
    let mut samples = trim_silence(&take)?;
    if wav.exists() {
        let old = read_mono48(&wav)?;
        if let Ok((a, b)) = speech_bounds(&old) {
            let (start, end) = speech_bounds(&samples)?;
            let head = a.max(start);
            let tail = (old.len() - b).max(samples.len() - end);
            let mut padded = vec![0.; head - start];
            padded.extend_from_slice(&samples);
            padded.resize(head + (end - start) + tail, 0.);
            samples = padded;
        }
    }
    if wav.exists() && !orig.exists() {
        std::fs::copy(&wav, &orig)?;
    }
    let tmp = dir.join(format!("{id}.wav.tmp"));
    let written =
        write_wav(&samples, &tmp).and_then(|_| std::fs::rename(&tmp, &wav).map_err(Error::from));
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    written?;

    let split = dir.join("split.json");
    if split.exists() {
        let mut entries: Vec<SplitEntry> = serde_json::from_str(&std::fs::read_to_string(&split)?)?;
        if let Some(e) = entries.iter_mut().find(|e| e.id == id) {
            e.patched = true;
        }
        std::fs::write(&split, serde_json::to_string_pretty(&entries)?)?;
    }
    Ok(())
}

/// `narration draft` 기본 초당 글자 수(공백·문장부호 제외). 실제 문장 WAV(앞뒤 무음 포함)로 잰 평균에 맞췄다.
pub const DRAFT_CPS: f32 = 5.0;
/// 임시 WAV 최소 길이(초)
pub const DRAFT_MIN_SECS: f32 = 1.0;

/// 낭독 길이 어림: 글자·숫자 수 / cps, 최소 `DRAFT_MIN_SECS`.
pub fn draft_secs(narration: &str, cps: f32) -> f32 {
    let n = narration.chars().filter(|c| c.is_alphanumeric()).count();
    (n as f32 / cps).max(DRAFT_MIN_SECS)
}

/// 어림 단어 시각: 대본 어절을 글자 수 비례로 [0, 소리 끝]에 나눠 놓는다(`n19@단어` 참조가 임시 WAV에서도 풀리게).
pub fn draft_words(id: &str, narration: &str, secs: f32) -> LineWords {
    let toks: Vec<&str> = narration
        .split_whitespace()
        .filter(|t| !words::normalize(t).is_empty())
        .collect();
    let lens: Vec<usize> = toks
        .iter()
        .map(|t| words::normalize(t).chars().count())
        .collect();
    let total: usize = lens.iter().sum::<usize>().max(1);
    let span = secs;
    let mut acc = 0usize;
    let words = toks
        .iter()
        .zip(&lens)
        .map(|(t, n)| {
            let start = span * acc as f32 / total as f32;
            acc += n;
            words::Word {
                text: t.to_string(),
                start,
                end: span * acc as f32 / total as f32,
            }
        })
        .collect();
    LineWords {
        id: id.to_string(),
        words,
    }
}

#[derive(Debug, Clone)]
pub struct Draft {
    pub dir: PathBuf,
    /// (문장 id, 초)
    pub lines: Vec<(String, f32)>,
    pub total: f32,
}

/// 내레이션 전 확인용 임시 WAV를 쓴다. 문장마다 `draft_secs` 길이의 조용한 220Hz 음(−34 dBFS, 앞뒤 20ms 페이드,
/// 48kHz 모노 16비트 — `Timeline::build`·`narration_track`이 읽는 형식)과 어림 `<id>.words.json`.
pub fn draft(episode: &Path, out: Option<&Path>, cps: f32) -> Result<Draft> {
    let ep = load_episode(episode)?;
    if ep.lines.is_empty() {
        return Err(Error::Audio("episode에 문장이 없다".into()));
    }
    let paths = ep.paths(episode);
    let dir = out
        .map(Path::to_path_buf)
        .unwrap_or_else(|| paths.json_dir.join("draft").join("audio"));
    if same_dir(&dir, &paths.audio_dir) {
        return Err(Error::Audio(format!(
            "{}는 회차 WAV 폴더다. 임시 WAV는 다른 폴더(--out, 기본 draft/audio)에 쓴다",
            dir.display()
        )));
    }
    std::fs::create_dir_all(&dir)?;
    let amp = 10f32.powf(-34.0 / 20.0);
    let fade = (0.02 * RATE as f32) as usize;
    let mut lines = Vec::new();
    for l in &ep.lines {
        let secs = draft_secs(&l.narration, cps);
        let n = (secs * RATE as f32).round() as usize;
        let samples: Vec<f32> = (0..n)
            .map(|i| {
                let env = (i.min(n - 1 - i) as f32 / fade as f32).min(1.0);
                amp * env * (i as f32 * 220.0 * std::f32::consts::TAU / RATE as f32).sin()
            })
            .collect();
        write_wav(&samples, &dir.join(format!("{}.wav", l.id)))?;
        words::save(&dir, &draft_words(&l.id, &l.narration, secs))?;
        lines.push((l.id.clone(), secs));
    }
    let total = lines.iter().map(|(_, s)| s).sum();
    Ok(Draft { dir, lines, total })
}

/// 두 경로가 같은 폴더인가. 아직 없는 경로는 있는 조상까지 canonicalize하고 나머지를 붙여 비교한다.
fn same_dir(a: &Path, b: &Path) -> bool {
    fn norm(p: &Path) -> PathBuf {
        let abs = if p.is_absolute() {
            p.to_path_buf()
        } else {
            std::env::current_dir().unwrap_or_default().join(p)
        };
        let mut rest = Vec::new();
        let mut cur = abs.as_path();
        loop {
            if let Ok(c) = std::fs::canonicalize(cur) {
                return rest
                    .iter()
                    .rev()
                    .fold(c, |acc: PathBuf, n: &&std::ffi::OsStr| acc.join(n));
            }
            match (cur.parent(), cur.file_name()) {
                (Some(parent), Some(name)) => {
                    rest.push(name);
                    cur = parent;
                }
                _ => return abs,
            }
        }
    }
    norm(a) == norm(b)
}
