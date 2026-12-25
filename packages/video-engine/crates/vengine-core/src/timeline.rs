use std::collections::HashMap;
use std::path::Path;

use crate::words::{self, LineWords};
use crate::{Anchor, Episode, Error, Result, Scene, TimeRef, wav};

/// 첫 장면 `signature: true`의 시작 시그니처 길이(초). 시간표는 이만큼 앞에 비워 두고 문장을 시작한다.
pub const SIGNATURE_SECS: f32 = 1.6;
/// 마지막 title 장면이 최소한 차지하는 길이(초): 페이드 0.5초 + 머무름
pub const TITLE_MIN_SECS: f32 = 1.0;

#[derive(Debug, Clone)]
pub struct LineSpan {
    pub id: String,
    pub start: f32,
    pub end: f32,
}

#[derive(Debug, Clone)]
pub struct Timeline {
    pub lines: Vec<LineSpan>,
    pub total: f32,
    /// (장면 첫 문장 id 또는 title이면 None, 시작, 끝) — 장면 순서대로. 시작은 늘 오름차순이다.
    scenes: Vec<(Option<String>, f32, f32)>,
    /// 첫 장면 앞 시그니처 구간
    signature: Option<(f32, f32)>,
    /// 단어 참조(`n19@여든일곱`)가 있는 문장의 (대본 narration, 단어 시각)
    words: HashMap<String, (String, LineWords)>,
    /// 회차의 board 기본 판(`Episode::board_style`). board 장면이 `style`을 안 쓰면 이 값을 쓴다.
    pub board_style: Option<String>,
}

impl Timeline {
    /// 회차 ep의 문장 순서와 폴더 audio_dir의 녹음 길이로 시간표를 만든다.
    pub fn build(ep: &Episode, audio_dir: &Path) -> Result<Timeline> {
        let t = ep.timing;
        let signature = ep
            .scenes
            .first()
            .filter(|s| s.signature)
            .map(|_| (0.0, SIGNATURE_SECS));
        let origin = signature.map_or(0.0, |s| s.1);
        let mut lines = Vec::new();
        let mut cursor = origin + t.lead_in;
        for l in &ep.lines {
            let path = audio_dir.join(format!("{}.wav", l.id));
            let r = hound::WavReader::open(&path)
                .map_err(|e| Error::Timeline(format!("{}: {e}", path.display())))?;
            let dur = r.duration() as f32 / r.spec().sample_rate as f32;
            lines.push(LineSpan {
                id: l.id.clone(),
                start: cursor,
                end: cursor + dur,
            });
            cursor += dur + t.added_gap();
        }
        let last_end = lines.last().map_or(origin + t.lead_in, |l| l.end);
        let mut total = last_end + t.outro;

        let n = ep.scenes.len();
        let mut starts: Vec<(Option<String>, f32)> = Vec::new();
        for (i, sc) in ep.scenes.iter().enumerate() {
            if sc.kind == "title" && sc.lines.is_empty() {
                if i + 1 != n {
                    return Err(Error::Timeline(format!(
                        "장면 {}(title): 문장 없는 title은 마지막 장면이어야 한다",
                        i + 1
                    )));
                }
                let start = if i == 0 {
                    origin
                } else {
                    last_end + t.added_gap()
                };
                total = total.max(start + TITLE_MIN_SECS);
                starts.push((None, start));
                continue;
            }
            let first = sc.lines.first().ok_or_else(|| {
                Error::Timeline(format!("장면 {}({})에 문장이 없다", i + 1, sc.kind))
            })?;
            let span = lines.iter().find(|l| &l.id == first).ok_or_else(|| {
                Error::Timeline(format!("장면 {}의 문장 {first}을 찾을 수 없다", i + 1))
            })?;
            starts.push((
                Some(first.clone()),
                if i == 0 { origin } else { span.start },
            ));
        }
        if starts.windows(2).any(|w| w[1].1 < w[0].1) {
            return Err(Error::Timeline(
                "장면 시작 시각이 대본 순서와 맞지 않는다".into(),
            ));
        }
        let scenes = starts
            .iter()
            .enumerate()
            .map(|(i, (key, start))| {
                let end = starts.get(i + 1).map_or(total, |n| n.1);
                (key.clone(), *start, end)
            })
            .collect();
        let words = load_word_refs(ep, audio_dir)?;
        Ok(Timeline {
            lines,
            total,
            scenes,
            signature,
            words,
            board_style: ep.board_style.clone(),
        })
    }

    /// 장면 순서대로 (시작, 끝)
    pub fn scene_spans(&self) -> Vec<(f32, f32)> {
        self.scenes.iter().map(|(_, s, e)| (*s, *e)).collect()
    }

    /// 첫 장면 앞 시그니처 구간(없으면 None)
    pub fn signature_span(&self) -> Option<(f32, f32)> {
        self.signature
    }

    /// 시각 `t`에 그릴 장면 번호. 시작 ≤ t < 끝인 장면, 첫 장면 시작 전이면(시그니처) 0, 끝 이후면 마지막 장면.
    pub fn scene_at(&self, t: f32) -> usize {
        if let Some(i) = self.scenes.iter().position(|(_, s, e)| *s <= t && t < *e) {
            return i;
        }
        match self.scenes.first() {
            Some((_, s, _)) if t < *s => 0,
            _ => self.scenes.len().saturating_sub(1),
        }
    }

    /// 문장 기준 시각을 초로 바꾼다. 알 수 없는 문장은 검증 단계에서 걸러지므로 0초로 본다.
    /// 단어 참조는 문장 시작 + 단어 시작 + offset. 단어를 못 찾는 참조는 `build`가 이미 오류로 막았다.
    pub fn resolve(&self, r: &TimeRef) -> f32 {
        let base = match (&r.line, r.anchor) {
            (Some(id), Anchor::Start) => self
                .lines
                .iter()
                .find(|l| &l.id == id)
                .map_or(0.0, |l| l.start),
            (Some(id), Anchor::End) => self
                .lines
                .iter()
                .find(|l| &l.id == id)
                .map_or(0.0, |l| l.end),
            _ => 0.0,
        };
        let word = match (&r.line, &r.word) {
            (Some(id), Some(w)) => self
                .words
                .get(id)
                .and_then(|(n, lw)| words::locate(n, lw, w))
                .unwrap_or(0.0),
            _ => 0.0,
        };
        base + word + r.offset
    }

    /// episode 밖에서 받은 시각 참조(`vengine frame --at`)를 초로 푼다. `resolve`와 달리 없는 문장·단어를
    /// 0초로 두지 않고 검증 오류로 알린다. 단어 참조는 `build`가 읽지 않은 문장이면 words 파일을 새로 읽는다.
    pub fn resolve_checked(&self, ep: &Episode, audio_dir: &Path, r: &TimeRef) -> Result<f32> {
        let Some(id) = &r.line else {
            return Ok(r.offset);
        };
        if !self.lines.iter().any(|l| &l.id == id) {
            return Err(Error::Validation(vec![format!("{r}: 없는 문장 id {id}")]));
        }
        let Some(w) = &r.word else {
            return Ok(self.resolve(r));
        };
        let narration = ep
            .lines
            .iter()
            .find(|l| &l.id == id)
            .map(|l| l.narration.clone())
            .unwrap_or_default();
        let lw = match self.words.get(id) {
            Some((_, lw)) => lw.clone(),
            None => {
                let p = words::path(audio_dir, id);
                match words::load(audio_dir, id)? {
                    None => {
                        return Err(Error::Validation(vec![format!(
                            "{r} — 문장 {id}의 단어 시각 파일 {}이 없다. 먼저 `vengine narration words <episode> {id}`를 실행한다",
                            p.display()
                        )]));
                    }
                    Some(_) if words::is_stale(audio_dir, id) => {
                        return Err(Error::Validation(vec![format!(
                            "{r} — 단어 시각 파일 {}이 {id}.wav보다 오래됐다. `vengine narration words <episode> {id}`를 다시 실행한다",
                            p.display()
                        )]));
                    }
                    Some(lw) => lw,
                }
            }
        };
        let at = words::locate(&narration, &lw, w).ok_or_else(|| {
            Error::Validation(vec![format!(
                "{r}의 단어를 문장 {id}의 대본과 whisper 단어에서 찾지 못했다(#{}번째). 대본: {narration} / whisper 단어: {}",
                w.nth,
                words::listing(&lw)
            )])
        })?;
        let base = self
            .lines
            .iter()
            .find(|l| &l.id == id)
            .map_or(0.0, |l| l.start);
        Ok(base + at + r.offset)
    }

    /// 장면이 차지하는 구간. 첫 문장 id(title은 문장 없음, 한 장면만 허용)로 장면을 찾는다.
    pub fn scene_span(&self, scene: &Scene) -> (f32, f32) {
        let key = if scene.kind == "title" && scene.lines.is_empty() {
            None
        } else {
            scene.lines.first()
        };
        self.scenes
            .iter()
            .find(|(k, _, _)| k.as_ref() == key)
            .map_or((0.0, self.total), |(_, s, e)| (*s, *e))
    }
}

/// 단어 참조가 있는 문장의 words 파일을 읽고 참조를 모두 확인한다.
/// words 파일 없음·WAV보다 오래됨·단어 없음은 검증 오류(종료 코드 2)로 모아 돌려준다. 조용히 0초로 두지 않는다.
fn load_word_refs(ep: &Episode, audio_dir: &Path) -> Result<HashMap<String, (String, LineWords)>> {
    let refs: Vec<(String, TimeRef)> = crate::time_refs(ep)
        .into_iter()
        .filter(|(_, t)| t.word.is_some())
        .collect();
    let mut loaded: HashMap<String, (String, LineWords)> = HashMap::new();
    let mut errs = Vec::new();
    let mut bad_lines: Vec<String> = Vec::new();
    for (place, t) in &refs {
        let (Some(id), Some(w)) = (&t.line, &t.word) else {
            continue;
        };
        if !ep.lines.iter().any(|l| &l.id == id) || bad_lines.contains(id) {
            continue;
        }
        if !loaded.contains_key(id) {
            let p = words::path(audio_dir, id);
            match words::load(audio_dir, id)? {
                None => {
                    errs.push(format!(
                        "{place}: {t} — 문장 {id}의 단어 시각 파일 {}이 없다. 먼저 `vengine narration words <episode>`를 실행한다",
                        p.display()
                    ));
                    bad_lines.push(id.clone());
                    continue;
                }
                Some(_) if words::is_stale(audio_dir, id) => {
                    errs.push(format!(
                        "{place}: {t} — 단어 시각 파일 {}이 {id}.wav보다 오래됐다(WAV를 다시 만들었다). `vengine narration words <episode> {id}`를 다시 실행한다",
                        p.display()
                    ));
                    bad_lines.push(id.clone());
                    continue;
                }
                Some(lw) => {
                    let narration = ep
                        .lines
                        .iter()
                        .find(|l| &l.id == id)
                        .map(|l| l.narration.clone())
                        .unwrap_or_default();
                    loaded.insert(id.clone(), (narration, lw));
                }
            }
        }
        let (narration, lw) = &loaded[id];
        if words::locate(narration, lw, w).is_none() {
            errs.push(format!(
                "{place}: {t}의 단어를 문장 {id}의 대본과 whisper 단어에서 찾지 못했다(#{}번째). 대본: {narration} / whisper 단어: {}",
                w.nth,
                words::listing(lw)
            ));
        }
    }
    if errs.is_empty() {
        Ok(loaded)
    } else {
        Err(Error::Validation(errs))
    }
}

/// 48kHz 모노 내레이션 트랙. 길이 = total×48000, 문장은 start 위치에 놓인다.
pub fn narration_track(ep: &Episode, tl: &Timeline, audio_dir: &Path) -> Result<Vec<f32>> {
    let mut out = vec![0.0f32; (tl.total * crate::wav::SAMPLE_RATE_HZ as f32).round() as usize];
    let mut next_sample = None;
    for (l, span) in ep.lines.iter().zip(&tl.lines) {
        let samples = wav::read_mono48(&audio_dir.join(format!("{}.wav", l.id)))?;
        let at = next_sample
            .unwrap_or_else(|| (span.start * crate::wav::SAMPLE_RATE_HZ as f32).round() as usize);
        if ep.timing.added_gap() == 0.0 {
            next_sample = Some(at + samples.len());
            if at + samples.len() > out.len() {
                out.resize(at + samples.len(), 0.0);
            }
        }
        for (i, s) in samples.iter().enumerate() {
            if let Some(o) = out.get_mut(at + i) {
                *o = *s;
            }
        }
    }
    Ok(out)
}
