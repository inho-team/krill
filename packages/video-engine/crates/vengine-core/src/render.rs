use std::collections::{HashSet, VecDeque};
use std::path::Path;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tiny_skia::Pixmap;

use crate::encode::{AudioInput, Encoder, FrameInputFormat};
use crate::scene::{DrawCtx, Overlay, SceneRenderer};
use crate::theme::Theme;
use crate::transition::{self, Transition, TransitionKind};
use crate::{Episode, Error, Result, Timeline};

static PROGRESS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static DONE: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static LAST: std::sync::Mutex<Option<Instant>> = std::sync::Mutex::new(None);

/// 렌더 진행 상황을 표준 오류에 JSON 줄로 쓸지 정한다(`vengine render --progress`).
pub fn report_progress(on: bool) {
    PROGRESS.store(on, std::sync::atomic::Ordering::Relaxed);
    DONE.store(0, std::sync::atomic::Ordering::Relaxed);
}

/// 끝낸 프레임 add장을 더하고, 1초에 한 번 이하(마지막 프레임은 항상)로 진행 줄을 쓴다.
fn progress(add: u32, total: u32) {
    use std::sync::atomic::Ordering::Relaxed;
    if !PROGRESS.load(Relaxed) {
        return;
    }
    let done = (DONE.fetch_add(add, Relaxed) + add).min(total);
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if done < total && last.is_some_and(|t| t.elapsed() < Duration::from_secs(1)) {
        return;
    }
    *last = Some(Instant::now());
    eprintln!("{{\"type\":\"progress\",\"frame\":{done},\"total\":{total}}}");
}

/// 글자 상자의 종류. 예전 render-log에는 자막만 있었으므로 없으면 `caption`으로 읽는다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BoxKind {
    /// 자막 층
    #[default]
    Caption,
    /// 장면 글자(board·chart·card·title·지도 라벨 등)
    Scene,
}

/// QA용 글자 상자 기록: 프레임, 상자(px), 글자 크기, 줄 수, 종류
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextBox {
    pub frame: u32,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub px: f32,
    pub lines: usize,
    #[serde(default)]
    pub kind: BoxKind,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct RenderLog {
    pub text_boxes: Vec<TextBox>,
    /// 믹스 통계(피크, BGM·효과음 수)
    #[serde(default)]
    pub mix: Option<crate::audio::MixStats>,
}

/// 장면 글자 상자의 중복 판정 열쇠(0.5px 단위 반올림)
fn box_key(b: &TextBox) -> [i32; 6] {
    let r = |v: f32| (v * 2.0).round() as i32;
    [r(b.x), r(b.y), r(b.w), r(b.h), r(b.px), b.lines as i32]
}

/// 두 글자 상자가 겹치는지(맞닿기만 하면 겹치지 않는다)
pub fn boxes_overlap(a: &TextBox, b: &TextBox) -> bool {
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/// 한 프레임의 장면 층을 그린다: 장면(전환 창이면 두 장면을 섞어서) → 맨 위 층(episode 오버레이, 섞지 않는다).
/// 자막 층(`Overlay`)은 호출자가 그 위에 그린다. render와 `--stills`가 같이 쓴다.
pub struct Composer<'a> {
    tl: &'a Timeline,
    scenes: &'a [Box<dyn SceneRenderer>],
    top: Option<&'a dyn SceneRenderer>,
    theme: &'a Theme,
    size: (u32, u32),
    spans: Vec<(f32, f32)>,
    trans: Vec<Option<Transition>>,
    /// page·book 전환 재료(그런 전환이 있을 때만 읽는다)
    book: Option<crate::book::BookAssets>,
}

impl<'a> Composer<'a> {
    /// 장면 전환은 `ep.scenes[i].body.transition`에서 읽는다(형식 오류는 검증이 이미 막았다. 여기서는 없는 것으로 본다).
    pub fn new(
        ep: &Episode,
        tl: &'a Timeline,
        scenes: &'a [Box<dyn SceneRenderer>],
        top: Option<&'a dyn SceneRenderer>,
        theme: &'a Theme,
    ) -> Self {
        let trans: Vec<Option<Transition>> = transition::resolve(ep, theme);
        let size = ep.format.aspect.size();
        let book = trans
            .iter()
            .flatten()
            .any(|t| matches!(t.kind, TransitionKind::Page | TransitionKind::Book))
            .then(|| crate::book::BookAssets::load(theme, size));
        Composer {
            tl,
            scenes,
            top,
            theme,
            size,
            spans: tl.scene_spans(),
            trans,
            book,
        }
    }

    /// 시각 t에 그리는 장면(전환 창이면 들어오는 장면 기준이 아니라 시간표 기준 장면)의 문맥. 자막 층에 넘긴다.
    pub fn ctx(&self, t: f32, frame: u32) -> DrawCtx<'a> {
        self.ctx_of(self.tl.scene_at(t), t, frame)
    }

    fn ctx_of(&self, idx: usize, t: f32, frame: u32) -> DrawCtx<'a> {
        DrawCtx {
            t,
            frame,
            span: self.spans[idx],
            size: self.size,
            theme: self.theme,
            timeline: self.tl,
        }
    }

    /// 그리지 못한 장면이 있으면 그 이유를 오류로 돌려준다. `draw` 뒤에 부른다.
    pub fn drawn(&self) -> Result<()> {
        let failed = self.scenes.iter().find_map(|s| s.failure());
        match failed.or_else(|| self.top.and_then(|t| t.failure())) {
            Some(why) => Err(Error::Scene(why)),
            None => Ok(()),
        }
    }

    /// 장면 층을 `pm`에 그리고 그린 글자 상자(장면 글자, 프레임 번호 채움)를 `log`에 더한다.
    /// 전환 창 동안 dissolve는 두 장면을 다 그리고 둘의 글자 상자를 모두 남긴다(창 밖에서는 한 장면만 그린다).
    pub fn draw(&self, pm: &mut Pixmap, t: f32, frame: u32, log: &mut Vec<TextBox>) {
        let start = log.len();
        match transition::blend_at(t, &self.spans, &self.trans) {
            None => {
                let idx = self.tl.scene_at(t);
                self.scenes[idx].draw_logged(pm, &self.ctx_of(idx, t, frame), log);
            }
            Some(b) => match b.kind {
                TransitionKind::Dissolve => {
                    self.scenes[b.from].draw_logged(pm, &self.ctx_of(b.from, t, frame), log);
                    if let Some(mut other) = Pixmap::new(pm.width(), pm.height()) {
                        self.scenes[b.to].draw_logged(
                            &mut other,
                            &self.ctx_of(b.to, t, frame),
                            log,
                        );
                        transition::mix_into(
                            pm.data_mut(),
                            other.data(),
                            crate::effects::ease(b.u),
                        );
                    }
                }
                TransitionKind::Zoom | TransitionKind::Slide => {
                    let (w, h) = (pm.width(), pm.height());
                    let (Some(mut a), Some(mut c)) = (Pixmap::new(w, h), Pixmap::new(w, h)) else {
                        return;
                    };
                    let mut scratch = Vec::new();
                    self.scenes[b.from].draw_logged(
                        &mut a,
                        &self.ctx_of(b.from, t, frame),
                        &mut scratch,
                    );
                    self.scenes[b.to].draw_logged(
                        &mut c,
                        &self.ctx_of(b.to, t, frame),
                        &mut scratch,
                    );
                    let e = crate::effects::ease(b.u);
                    pm.fill(tiny_skia::Color::BLACK);
                    let (fw, fh) = (w as f32, h as f32);
                    let paint = |o: f32| tiny_skia::PixmapPaint {
                        opacity: o.clamp(0.0, 1.0),
                        quality: tiny_skia::FilterQuality::Bilinear,
                        ..Default::default()
                    };
                    let scaled = |z: f32| {
                        tiny_skia::Transform::from_row(
                            z,
                            0.0,
                            0.0,
                            z,
                            fw / 2.0 - fw * z / 2.0,
                            fh / 2.0 - fh * z / 2.0,
                        )
                    };
                    if b.kind == TransitionKind::Zoom {
                        pm.draw_pixmap(
                            0,
                            0,
                            a.as_ref(),
                            &paint(1.0 - e * 0.6),
                            scaled(1.0 + 0.3 * e),
                            None,
                        );
                        pm.draw_pixmap(0, 0, c.as_ref(), &paint(e), scaled(0.8 + 0.2 * e), None);
                    } else {
                        let off = e * fw;
                        pm.draw_pixmap(
                            0,
                            0,
                            a.as_ref(),
                            &paint(1.0),
                            tiny_skia::Transform::from_translate(-off, 0.0),
                            None,
                        );
                        pm.draw_pixmap(
                            0,
                            0,
                            c.as_ref(),
                            &paint(1.0),
                            tiny_skia::Transform::from_translate(fw - off, 0.0),
                            None,
                        );
                    }
                }
                TransitionKind::Page | TransitionKind::Book => {
                    let (w, h) = (pm.width(), pm.height());
                    let (Some(mut a), Some(mut c)) = (Pixmap::new(w, h), Pixmap::new(w, h)) else {
                        return;
                    };
                    let mut scratch = Vec::new();
                    self.scenes[b.from].draw_logged(
                        &mut a,
                        &self.ctx_of(b.from, t, frame),
                        &mut scratch,
                    );
                    self.scenes[b.to].draw_logged(
                        &mut c,
                        &self.ctx_of(b.to, t, frame),
                        &mut scratch,
                    );
                    let Some(assets) = &self.book else { return };
                    if b.kind == TransitionKind::Page {
                        crate::book::page_turn(pm, &a, &c, assets, b.u);
                    } else {
                        let part = self.trans[b.to].and_then(|x| x.part).unwrap_or(2);
                        crate::book::book_swap(pm, &a, &c, assets, self.theme, part, b.u);
                    }
                }
                TransitionKind::Glitch => {
                    let idx = if b.u < 0.5 { b.from } else { b.to };
                    self.scenes[idx].draw_logged(pm, &self.ctx_of(idx, t, frame), log);
                    let k = 1.0 - (2.0 * b.u - 1.0).abs();
                    transition::glitch(pm, k * k, frame);
                }
                TransitionKind::DipBlack | TransitionKind::DipWhite => {
                    let c = if b.kind == TransitionKind::DipBlack {
                        0
                    } else {
                        255
                    };
                    if b.u < 0.5 {
                        self.scenes[b.from].draw_logged(pm, &self.ctx_of(b.from, t, frame), log);
                        transition::fade_toward(pm.data_mut(), c, crate::effects::ease(b.u * 2.0));
                    } else {
                        self.scenes[b.to].draw_logged(pm, &self.ctx_of(b.to, t, frame), log);
                        transition::fade_toward(
                            pm.data_mut(),
                            c,
                            1.0 - crate::effects::ease(b.u * 2.0 - 1.0),
                        );
                    }
                }
            },
        }
        if let Some(top) = self.top {
            top.draw_logged(pm, &self.ctx(t, frame), log);
        }
        for b in &mut log[start..] {
            b.frame = frame;
            b.kind = BoxKind::Scene;
        }
    }
}

/// 장면 렌더러는 `ep.scenes`와 같은 순서로 넘긴다. 이미 prepare된 상태여야 한다.
/// `top`은 장면 위·자막 아래에 한 번만 그리는 층(episode 최상위 오버레이). 전환 창에서도 섞지 않는다.
#[allow(clippy::too_many_arguments)]
pub fn render_episode(
    ep: &Episode,
    tl: &Timeline,
    scenes: Vec<Box<dyn SceneRenderer>>,
    top: Option<Box<dyn SceneRenderer>>,
    overlays: &[Box<dyn Overlay>],
    theme: &Theme,
    audio: &[f32],
    out: &Path,
    log: &mut RenderLog,
) -> Result<()> {
    render_episode_cached(ep, tl, scenes, top, overlays, theme, audio, out, log, None)
}

/// 인코더에 보낼 픽셀, 글자 상자, 장면 글자 수를 함께 보존한다.
pub type PreparedFrame = (Vec<u8>, Vec<TextBox>, usize);

pub type SegmentLog = Vec<(Vec<TextBox>, usize)>;

pub trait SegmentCache {
    /// range 프레임의 영상을 path로 복원하고 프레임별 글자 정보를 반환한다.
    fn restore(&self, range: std::ops::Range<u32>, path: &Path) -> Option<SegmentLog>;
    /// range 프레임의 영상 path와 글자 정보 boxes를 함께 저장한다.
    fn save(&self, range: std::ops::Range<u32>, path: &Path, boxes: &SegmentLog);
}

pub trait AudioCache {
    /// 검증한 음성 트랙을 이번 렌더의 임시 경로 path에 복원한다.
    fn restore(&self, path: &Path) -> bool;
    /// 추출한 음성 트랙 path를 저장한다.
    fn save(&self, path: &Path) -> std::io::Result<()>;
}

pub trait FrameCache: Sync {
    /// 최종 믹스 wav와 일치하는 음성 캐시를 준비한다.
    fn audio(&self, _wav: &Path) -> Option<Box<dyn AudioCache>> {
        None
    }

    /// 독립 인코딩을 선택했을 때만 구간 저장소를 제공한다.
    fn segments(&self) -> Option<&dyn SegmentCache> {
        None
    }

    /// frame 번호와 format 입력 형식에 맞는 프레임을 읽는다.
    fn load(&self, frame: u32, format: FrameInputFormat) -> Option<PreparedFrame>;
    /// frame 번호와 format 입력 형식에 맞춰 완성한 data를 기록한다.
    fn store(&self, frame: u32, format: FrameInputFormat, data: &PreparedFrame);
}

/// 회차 ep의 시간표 tl에 따라 scenes, 상단 top, overlays를 theme으로 합성한다.
/// 음원 audio와 함께 out에 저장하고 log에 기록하며 cache가 있으면 완성한 프레임을 재사용한다.
#[allow(clippy::too_many_arguments)]
pub fn render_episode_cached(
    ep: &Episode,
    tl: &Timeline,
    scenes: Vec<Box<dyn SceneRenderer>>,
    top: Option<Box<dyn SceneRenderer>>,
    overlays: &[Box<dyn Overlay>],
    theme: &Theme,
    audio: &[f32],
    out: &Path,
    log: &mut RenderLog,
    cache: Option<&dyn FrameCache>,
) -> Result<()> {
    let spans = tl.scene_spans();
    if scenes.len() != ep.scenes.len() || spans.len() != ep.scenes.len() {
        return Err(Error::Timeline(format!(
            "장면 렌더러 수({})와 장면 수({})가 다르다",
            scenes.len(),
            ep.scenes.len()
        )));
    }
    let size = ep.format.aspect.size();
    let fps = ep.format.fps;
    let frames = (tl.total as f64 * fps as f64 - 1e-3).ceil() as u32;

    let wav = tempfile::Builder::new().suffix(".wav").tempfile()?;
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: crate::wav::SAMPLE_RATE_HZ,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(wav.path(), spec)?;
    for s in audio {
        w.write_sample((s * 32767.0).round().clamp(-32768.0, 32767.0) as i16)?;
    }
    w.finalize()?;

    let track = cache.and_then(|c| c.audio(wav.path())).and_then(|slot| {
        tempfile::Builder::new()
            .suffix(".m4a")
            .tempfile()
            .ok()
            .map(|file| (slot, file))
    });
    let input = match &track {
        Some((slot, file)) if slot.restore(file.path()) => AudioInput::Aac(file.path()),
        _ => AudioInput::Wav(wav.path()),
    };
    let comp = Composer::new(ep, tl, &scenes, top.as_deref(), theme);
    let format = FrameInputFormat::for_render(size);
    let frame_size = tiny_skia::IntSize::from_wh(size.0, size.1)
        .ok_or_else(|| Error::Timeline("프레임 크기가 0이다".into()))?;
    let frame_bytes = size.0 as usize * size.1 as usize * 4;
    let mut seen = HashSet::new();
    let mut seen_overlap = HashSet::new();
    let window = std::thread::available_parallelism().map_or(4, |n| n.get());
    let mut push = Duration::ZERO;
    let draw = |frame: u32| {
        if let Some(hit) = cache.and_then(|c| c.load(frame, format)) {
            return Ok(hit);
        }
        let t = frame as f32 / fps as f32;
        let mut pm = Pixmap::from_vec(format.rgba_buffer(frame_bytes), frame_size)
            .ok_or_else(|| Error::Timeline("프레임 버퍼 크기가 잘못됐다".into()))?;
        let mut boxes = Vec::new();
        comp.draw(&mut pm, t, frame, &mut boxes);
        comp.drawn()?;
        let ctx = comp.ctx(t, frame);
        let scene_n = boxes.len();
        for o in overlays {
            o.draw(&mut pm, &ctx, &mut boxes);
        }
        let result = (format.prepare(pm.take())?, boxes, scene_n);
        if let Some(cache) = cache {
            cache.store(frame, format, &result);
        }
        Ok(result)
    };
    let mut record = |boxes: &[TextBox], scene_n: usize| {
        let (scene_boxes, caption_boxes) = boxes.split_at(scene_n);
        for b in scene_boxes {
            let key = box_key(b);
            let first = seen.insert(key);
            let hits = caption_boxes.iter().any(|c| boxes_overlap(b, c));
            if first || (hits && seen_overlap.insert(key)) {
                if first && hits {
                    seen_overlap.insert(key);
                }
                log.text_boxes.push(b.clone());
            }
        }
        log.text_boxes.extend_from_slice(caption_boxes);
    };
    let segments = cache
        .and_then(|c| c.segments())
        .filter(|_| Encoder::supports_segments() && frames > 0);
    let mut timing = FrameTiming::default();
    let mut finish = Duration::ZERO;
    let temp = segments.map(|_| tempfile::tempdir()).transpose()?;
    let mut list = String::new();
    let mut reused = 0;
    let mut start = 0;
    loop {
        let end = if segments.is_some() {
            segment_end(start, frames, fps)
        } else {
            frames
        };
        let path = if let Some(dir) = &temp {
            list.push_str(&format!("file '{start}.mp4'\n"));
            dir.path().join(format!("{start}.mp4"))
        } else {
            out.to_owned()
        };
        if let Some(boxes) = segments.and_then(|c| c.restore(start..end, &path)) {
            for (items, n) in boxes {
                record(&items, n);
            }
            reused += end - start;
            progress(end - start, frames);
        } else {
            let mut logs = Vec::new();
            let mut encode = |mut enc: Encoder| -> Result<()> {
                let part = stream_frames(
                    end - start,
                    window,
                    |i| draw(start + i),
                    |(data, boxes, n)| {
                        record(&boxes, n);
                        if segments.is_some() {
                            logs.push((boxes, n));
                        }
                        let started = Instant::now();
                        enc.push(&data)?;
                        push += started.elapsed();
                        progress(1, frames);
                        Ok(())
                    },
                )?;
                timing.draw_sum += part.draw_sum;
                timing.ordered_wait += part.ordered_wait;
                let started = Instant::now();
                enc.finish()?;
                finish += started.elapsed();
                Ok(())
            };
            if segments.is_some() {
                encode(Encoder::start_segment(&path, size, fps, format)?)?;
            } else if matches!(input, AudioInput::Wav(_))
                && Encoder::supports_segments()
                && std::env::var("VENGINE_PARALLEL_AUDIO").as_deref() == Ok("on")
            {
                let dir = tempfile::tempdir()?;
                crate::encode::parallel_tracks(dir.path(), wav.path(), out, |video| {
                    encode(Encoder::start_segment(video, size, fps, format)?)
                })?;
                eprintln!("parallel_audio=on");
            } else {
                encode(Encoder::start_with_audio(out, size, fps, input)?)?;
            }
            if let Some(cache) = segments {
                cache.save(start..end, &path, &logs);
            }
        }
        if end == frames {
            break;
        }
        start = end;
    }
    if let Some(dir) = temp {
        let started = Instant::now();
        let manifest = dir.path().join("list.ffconcat");
        std::fs::write(&manifest, list)?;
        Encoder::join_with_audio(&manifest, input, out)?;
        finish += started.elapsed();
        eprintln!(
            "segment_cache reused_frames={reused} encoded_frames={}",
            frames - reused
        );
    }
    if let Some((slot, file)) = &track {
        match input {
            AudioInput::Aac(_) => eprintln!("audio_cache hit"),
            AudioInput::Wav(_) => {
                let saved = crate::encode::extract_audio(out, file.path())
                    .and_then(|()| Ok(slot.save(file.path())?));
                match saved {
                    Ok(()) => eprintln!("audio_cache miss saved"),
                    Err(e) => eprintln!("audio_cache miss 저장 실패: {e}"),
                }
            }
        }
    }
    eprintln!(
        "render frames={frames} window={window} draw_sum_ms={} ordered_wait_ms={} push_ms={} finish_ms={}",
        timing.draw_sum.as_millis(),
        timing.ordered_wait.as_millis(),
        push.as_millis(),
        finish.as_millis(),
    );
    Ok(())
}

/// start에서 시작하는 5초 구간의 끝을 전체 frames와 초당 fps로 계산하고 짧은 꼬리를 합친다.
fn segment_end(start: u32, frames: u32, fps: u32) -> u32 {
    const SECONDS: u32 = 5;
    let end = start.saturating_add(fps.max(1).saturating_mul(SECONDS));
    if frames.saturating_sub(end) < 3 {
        frames
    } else {
        end
    }
}

#[derive(Default)]
struct FrameTiming {
    draw_sum: Duration,
    ordered_wait: Duration,
}

// frames개를 draw로 그리되 처리 중인 프레임을 window개로 제한하고 consume에 번호순으로 넘긴다.
// Rayon 작업자 안에서는 같은 풀의 결과를 기다리며 멈추지 않도록 직접 그린다.
fn stream_frames<T: Send>(
    frames: u32,
    window: usize,
    draw: impl Fn(u32) -> Result<T> + Sync,
    mut consume: impl FnMut(T) -> Result<()>,
) -> Result<FrameTiming> {
    let mut timing = FrameTiming::default();
    if rayon::current_thread_index().is_some() {
        for frame in 0..frames {
            let started = Instant::now();
            let output = draw(frame)?;
            timing.draw_sum += started.elapsed();
            consume(output)?;
        }
        return Ok(timing);
    }
    let draw = &draw;
    rayon::in_place_scope_fifo(|scope| {
        let mut pending = VecDeque::with_capacity(window);
        let mut next = 0;
        for frame in 0..frames {
            while next < frames && pending.len() < window {
                let index = next;
                let (sender, receiver) = mpsc::sync_channel(1);
                scope.spawn_fifo(move |_| {
                    let started = Instant::now();
                    let result = draw(index);
                    let _ = sender.send((result, started.elapsed()));
                });
                pending.push_back(receiver);
                next += 1;
            }
            let Some(receiver) = pending.pop_front() else {
                return Err(Error::Timeline(format!(
                    "{frame}번 프레임을 기다리는 대기열이 비었다"
                )));
            };
            let started = Instant::now();
            let (output, elapsed) = receiver.recv().map_err(|_| {
                Error::Timeline(format!("{frame}번 프레임의 렌더링 작업이 중단됐다"))
            })?;
            timing.ordered_wait += started.elapsed();
            timing.draw_sum += elapsed;
            consume(output?)?;
        }
        Ok(timing)
    })
}

#[cfg(test)]
mod stream_tests {
    use super::*;

    /// 두 트랙 중 하나라도 실패하면 기존 출력이 보존되고 원래 오류가 반환되는지 확인한다.
    #[test]
    fn parallel_track_failure_preserves_output() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("existing.mp4");
        let missing = dir.path().join("missing.wav");
        std::fs::write(&out, b"original").unwrap();
        let error = crate::encode::parallel_tracks(dir.path(), &missing, &out, |_| {
            Err(Error::Timeline("video failed".into()))
        })
        .unwrap_err();
        assert!(matches!(error, Error::Timeline(message) if message == "video failed"));
        let error =
            crate::encode::parallel_tracks(dir.path(), &missing, &out, |_| Ok(())).unwrap_err();
        assert!(matches!(error, Error::Ffmpeg(message) if message.contains("missing.wav")));
        assert_eq!(std::fs::read(out).unwrap(), b"original");
    }

    // 짧은 마지막 구간을 포함한 분할 경계를 확인한다.
    #[test]
    fn segment_boundaries() {
        assert_eq!(segment_end(0, 152, 30), 152);
        assert_eq!(segment_end(0, 153, 30), 150);
        assert_eq!(segment_end(150, 153, 30), 153);
        assert_eq!(segment_end(0, 1, 24), 1);
    }

    // 대기열을 여러 번 채워도 프레임이 순서대로 전달되는지 확인한다.
    #[test]
    fn delivers_frames_in_order() {
        let mut output = Vec::new();
        stream_frames(9, 3, Ok, |frame| {
            output.push(frame);
            Ok(())
        })
        .unwrap();
        assert_eq!(output, (0..9).collect::<Vec<_>>());
    }

    // 그리기에 실패하면 앞선 프레임까지만 전달하고 오류를 반환하는지 확인한다.
    #[test]
    fn stops_at_draw_error() {
        let mut output = Vec::new();
        let result = stream_frames(
            8,
            3,
            |frame| {
                if frame == 2 {
                    return Err(Error::Scene("그리기 실패".into()));
                }
                Ok(frame)
            },
            |frame| {
                output.push(frame);
                Ok(())
            },
        );
        assert!(matches!(result, Err(Error::Scene(_))));
        assert_eq!(output, [0, 1]);
    }

    // 인코딩에 실패하면 대기 중인 프레임을 버리고 오류를 반환하는지 확인한다.
    #[test]
    fn stops_at_consumer_error() {
        let mut output = Vec::new();
        let result = stream_frames(8, 3, Ok, |frame| {
            output.push(frame);
            Err(Error::Ffmpeg("전송 실패".into()))
        });
        assert!(matches!(result, Err(Error::Ffmpeg(_))));
        assert_eq!(output, [0]);
    }

    // 작업자가 패닉을 일으켜도 소비자가 채널에서 무한 대기하지 않는지 확인한다.
    #[test]
    #[should_panic(expected = "그리기 중단")]
    fn propagates_draw_panic() {
        let _ = stream_frames(4, 2, |_| -> Result<()> { panic!("그리기 중단") }, Ok);
    }
}
