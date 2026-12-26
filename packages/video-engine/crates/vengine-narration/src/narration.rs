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
                    Error::Audio("HOME is not set, so ~ paths cannot be resolved".into())
                })?;
            Ok(PathBuf::from(home).join(rest))
        }
        Err(_) => Ok(p.to_path_buf()),
    }
}

/// Looks at the given model path, the environment setting and the default model, in that order.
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
            .ok_or_else(|| Error::Audio("the default model path has no file name".into()))?;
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
        .map_err(|e| Error::Audio(format!("{what} could not be started: {e}")))?;
    if !out.status.success() {
        return Err(Error::Audio(format!(
            "{what} failed: {}",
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

/// Gets word times with whisper-cli. whisper accepts only 16kHz mono, so ffmpeg converts it first.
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
        if executable.is_some() || !m.contains("could not be started") {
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

/// Cuts the full WAV by sentence and writes `<audio_dir>/<id>.wav` and `<audio_dir>/split.json` (the same `Episode::paths` as render).
/// Returns the `id (score)` list of sentences that scored below 0.8.
pub fn split(full: &Path, episode: &Path, model: Option<&Path>) -> Result<Vec<String>> {
    split_speaker(full, episode, model, None)
}

/// Picks only this speaker's sentences in a conversation episode. With `speaker` None, all sentences (single-reader episode).
/// It is an error to leave out the speaker in a conversation episode (`speakers`) or to give one in a single-reader episode.
pub fn speaker_lines<'a>(ep: &'a Episode, speaker: Option<&str>) -> Result<Vec<&'a Line>> {
    match (speaker, ep.speakers.is_empty()) {
        (None, true) => Ok(ep.lines.iter().collect()),
        (None, false) => {
            let ids: Vec<&str> = ep.speakers.keys().map(String::as_str).collect();
            Err(Error::Audio(format!(
                "a conversation episode (speakers: {}) is synthesized and split per speaker. Pass --speaker <id>",
                ids.join(", ")
            )))
        }
        (Some(s), true) => Err(Error::Audio(format!(
            "--speaker {s}: this episode has no speakers"
        ))),
        (Some(s), false) => {
            if !ep.speakers.contains_key(s) {
                let ids: Vec<&str> = ep.speakers.keys().map(String::as_str).collect();
                return Err(Error::Audio(format!(
                    "unknown speaker: {s} (available: {})",
                    ids.join(", ")
                )));
            }
            let picked: Vec<&Line> = ep
                .lines
                .iter()
                .filter(|l| l.speaker.as_deref() == Some(s))
                .collect();
            if picked.is_empty() {
                return Err(Error::Audio(format!("speaker {s} has no sentences")));
            }
            Ok(picked)
        }
    }
}

/// Per-speaker version of `split`. A conversation episode aligns and cuts each speaker's separately synthesized full WAV to that speaker's sentences only.
/// Leaves the other speakers' `<id>.wav` files and split.json entries alone, replaces only this speaker's entries and writes them back in script order.
pub fn split_speaker(
    full: &Path,
    episode: &Path,
    model: Option<&Path>,
    speaker: Option<&str>,
) -> Result<Vec<String>> {
    let ep = load_episode(episode)?;
    if ep.lines.is_empty() {
        return Err(Error::Audio("the episode has no sentences".into()));
    }
    let lines = speaker_lines(&ep, speaker)?;
    let model = resolve_model(model)?;
    if !model.exists() {
        return Err(Error::Audio(format!(
            "whisper model not found: {}",
            model.display()
        )));
    }
    let samples = read_mono48(full)?;
    let words = transcribe(full, &model)?;
    if words.is_empty() {
        return Err(Error::Audio("whisper found no words".into()));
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

/// Previous contents of the recordings that the split will overwrite. Restored when the speaker check fails.
pub struct Recordings(Vec<(PathBuf, Option<Vec<u8>>)>);

impl Recordings {
    /// Remembers the current contents of the WAVs and word times of the sentences ids and split.json in the recording folder dir.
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

    /// Restores the remembered contents and removes files that the split newly created.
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

/// From the words timed on the full WAV, picks those that start within the sentence range [a, b) and converts them to times in the sentence WAV (0..b−a).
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

/// Measures word times with whisper for each sentence WAV (`<audio_dir>/<id>.wav`) and writes `<audio_dir>/<id>.words.json`.
/// With `ids` None, all sentences. Returns the paths of the written files.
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
                    return Err(Error::Audio(format!("unknown sentence id: {id}")));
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
            "sentence WAV not found: {}",
            missing.join(", ")
        )));
    }
    let model = resolve_model(model)?;
    if !model.exists() {
        return Err(Error::Audio(format!(
            "whisper model not found: {}",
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

/// Trims leading and trailing silence (below −45 dBFS, 10ms-window RMS), leaving 50ms.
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
        return Err(Error::Audio("the received WAV is all silence".into()));
    };
    Ok((f * WIN, ((l + 1) * WIN).min(samples.len())))
}

/// Replaces the sentence id of episode with the recording take, keeping the original and a record of the replacement.
pub fn patch(episode: &Path, id: &str, take: &Path) -> Result<()> {
    let ep = load_episode(episode)?;
    if ep.audio.profile.is_some() {
        return Err(Error::Audio(
            "this profile synthesizes everything again instead of replacing single sentences"
                .into(),
        ));
    }
    if !ep.lines.iter().any(|l| l.id == id) {
        return Err(Error::Audio(format!("unknown sentence id: {id}")));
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

/// Default characters per second for `narration draft` (without spaces and punctuation). Set to the average measured on real sentence WAVs (including leading and trailing silence).
pub const DRAFT_CPS: f32 = 5.0;
/// Minimum length of a placeholder WAV (seconds)
pub const DRAFT_MIN_SECS: f32 = 1.0;

/// Estimated reading time: letters and digits / cps, at least `DRAFT_MIN_SECS`.
pub fn draft_secs(narration: &str, cps: f32) -> f32 {
    let n = narration.chars().filter(|c| c.is_alphanumeric()).count();
    (n as f32 / cps).max(DRAFT_MIN_SECS)
}

/// Estimated word times: spreads the script words over [0, end of sound] in proportion to their length (so that `n19@word` references resolve with placeholder WAVs too).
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
    /// (sentence id, seconds)
    pub lines: Vec<(String, f32)>,
    pub total: f32,
}

/// Writes placeholder WAVs for checking before the narration exists. For each sentence, silence of `draft_secs` length (48kHz mono 16-bit, the format that `Timeline::build` and `narration_track` read) and an estimated `<id>.words.json`.
pub fn draft(episode: &Path, out: Option<&Path>, cps: f32) -> Result<Draft> {
    let ep = load_episode(episode)?;
    if ep.lines.is_empty() {
        return Err(Error::Audio("the episode has no sentences".into()));
    }
    let paths = ep.paths(episode);
    let dir = out
        .map(Path::to_path_buf)
        .unwrap_or_else(|| paths.json_dir.join("draft").join("audio"));
    if same_dir(&dir, &paths.audio_dir) {
        return Err(Error::Audio(format!(
            "{} is the episode's WAV folder. Write placeholder WAVs to another folder (--out, default draft/audio)",
            dir.display()
        )));
    }
    std::fs::create_dir_all(&dir)?;
    let mut lines = Vec::new();
    for l in &ep.lines {
        let secs = draft_secs(&l.narration, cps);
        let n = (secs * RATE as f32).round() as usize;
        write_wav(&vec![0.0; n], &dir.join(format!("{}.wav", l.id)))?;
        words::save(&dir, &draft_words(&l.id, &l.narration, secs))?;
        lines.push((l.id.clone(), secs));
    }
    let total = lines.iter().map(|(_, s)| s).sum();
    Ok(Draft { dir, lines, total })
}

/// Whether two paths are the same folder. For a path that does not exist yet, canonicalizes up to the existing ancestor and appends the rest before comparing.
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
